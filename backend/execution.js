import { spawn } from 'child_process'
import { v4 as uuidv4 } from 'uuid'

const MAX_CODE_BYTES = 50_000
const MAX_STDIN_BYTES = 128_000
const MAX_OUTPUT_BYTES = 64_000
const DEFAULT_TIMEOUT_MS = 8000

const NODE_GLOBALS_SHIM = `
const fs = require('fs');
const Module = require('module');
let _stdinLoaded = false;
let _stdinLines = [];
let _stdinIdx = 0;
function _nextLine() {
  if (!_stdinLoaded) {
    _stdinLoaded = true;
    try {
      const raw = fs.readFileSync(0, 'utf8');
      if (raw.length > 0) {
        _stdinLines = raw.replace(/\\r\\n/g, '\\n').split('\\n');
        if (_stdinLines.length > 0 && _stdinLines[_stdinLines.length - 1] === '') {
          _stdinLines.pop();
        }
      }
    } catch {}
  }
  return _stdinIdx < _stdinLines.length ? _stdinLines[_stdinIdx++] : null;
}
if (typeof globalThis.prompt !== 'function') {
  globalThis.prompt = function prompt(_msg, defaultValue) {
    const line = _nextLine();
    if (line !== null) return line;
    return defaultValue !== undefined ? String(defaultValue) : '';
  };
}
if (typeof globalThis.alert !== 'function') {
  globalThis.alert = function alert(...args) {
    console.log(...args);
  };
}
if (typeof globalThis.confirm !== 'function') {
  globalThis.confirm = function confirm(_msg, defaultValue = true) {
    const line = _nextLine();
    if (line === null) return Boolean(defaultValue);
    return !/^(n|no|false|0)$/i.test(line.trim());
  };
}
const _origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'prompt-sync') {
    return () => (msg, defVal) => globalThis.prompt(msg, defVal);
  }
  return _origLoad.apply(this, arguments);
};
`.trim()

const NODE_GLOBALS_SHIM_B64 = Buffer.from(NODE_GLOBALS_SHIM, 'utf8').toString('base64')

export const SUPPORTED_EXEC_LANGUAGES = ['javascript', 'typescript', 'python', 'c', 'cpp']

function getDockerBin() {
  return process.env.DOCKER_BIN || 'docker'
}

export function checkLocalDockerAvailable(timeoutMs = 2000) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    let child
    try {
      child = spawn(getDockerBin(), ['info'], {
        stdio: 'ignore',
        env: {
          PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
          ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
        },
      })
    } catch {
      return finish(false)
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      finish(false)
    }, timeoutMs)
    child.on('error', () => finish(false))
    child.on('close', (code) => finish(code === 0))
  })
}

export async function checkExecutionAvailability() {
  const runnerUrl = (process.env.RUNNER_URL || '').trim().replace(/\/+$/, '')
  if (runnerUrl) {
    try {
      const controller = new AbortController()
      const t = setTimeout(() => controller.abort(), 2500)
      const res = await fetch(`${runnerUrl}/health`, { signal: controller.signal })
      clearTimeout(t)
      if (!res.ok) {
        return { available: false, mode: 'remote-runner', message: 'Code execution is not available' }
      }
      const data = await res.json().catch(() => ({}))
      const ok = !!data.executionAvailable
      return {
        available: ok,
        mode: 'remote-runner',
        ...(ok ? {} : { message: 'Code execution is not available' }),
      }
    } catch {
      return { available: false, mode: 'remote-runner', message: 'Code execution is not available' }
    }
  }

  const dockerOk = await checkLocalDockerAvailable()
  return {
    available: dockerOk,
    mode: dockerOk ? 'local-docker' : 'disabled',
    ...(dockerOk ? {} : { message: 'Code execution is not available' }),
  }
}

function getImageForLanguage(language) {
  if (language === 'javascript' || language === 'typescript') {
    return process.env.EXEC_IMAGE_NODE || 'node:22-alpine'
  }
  if (language === 'python') {
    return process.env.EXEC_IMAGE_PYTHON || 'python:3.12-slim'
  }
  if (language === 'c' || language === 'cpp') {
    return process.env.EXEC_IMAGE_CPP || 'collabos-sandbox-cpp:latest'
  }
  return null
}

function forceKillContainer(containerName) {
  try {
    const killer = spawn(getDockerBin(), ['rm', '-f', containerName], {
      stdio: 'ignore',
      env: { PATH: process.env.PATH, DOCKER_HOST: process.env.DOCKER_HOST },
    })
    killer.on('error', () => {})
  } catch {}
}

function runDockerContainer(image, shellCmd, inputStreamBuffer, { timeout = DEFAULT_TIMEOUT_MS, maxOutputBytes = MAX_OUTPUT_BYTES } = {}) {
  return new Promise((resolve) => {
    const startTime = Date.now()
    const containerName = `collabos-exec-${uuidv4().slice(0, 12)}`
    const dockerBin = getDockerBin()
    const memoryLimit = process.env.EXEC_MEMORY_LIMIT || '128m'
    const cpuLimit = process.env.EXEC_CPU_LIMIT || '0.5'
    const pidsLimit = process.env.EXEC_PIDS_LIMIT || '64'

    const args = [
      'run',
      '--rm',
      '-i',
      '--name', containerName,
      '--network', 'none',
      '--read-only',
      '--user', '65534:65534',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '--memory', memoryLimit,
      '--memory-swap', memoryLimit,
      '--cpus', cpuLimit,
      '--pids-limit', pidsLimit,
      '--tmpfs', '/work:rw,exec,nosuid,nodev,size=64m,uid=65534,gid=65534,mode=0700',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=32m,uid=65534,gid=65534,mode=0700',
      '-w', '/work',
      image,
      'sh', '-c', shellCmd,
    ]

    let child
    try {
      child = spawn(dockerBin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
          ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
        },
      })
    } catch (err) {
      return resolve({
        stdout: '',
        stderr: `Docker sandbox unavailable (${err.message}); code execution refused.`,
        exitCode: 1,
        executionTime: Date.now() - startTime,
        sandboxUnavailable: true,
      })
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    let killedByTimeout = false
    let killedByOutput = false

    const timer = setTimeout(() => {
      killedByTimeout = true
      forceKillContainer(containerName)
      try { child.kill('SIGKILL') } catch {}
    }, timeout)

    child.stdout.on('data', (chunk) => {
      if (killedByOutput) return
      const s = chunk.toString()
      if (stdout.length + stderr.length + s.length > maxOutputBytes) {
        const remaining = Math.max(0, maxOutputBytes - stdout.length - stderr.length)
        stdout += s.slice(0, remaining)
        killedByOutput = true
        forceKillContainer(containerName)
        try { child.kill('SIGKILL') } catch {}
      } else {
        stdout += s
      }
    })

    child.stderr.on('data', (chunk) => {
      if (killedByOutput) return
      const s = chunk.toString()
      if (stdout.length + stderr.length + s.length > maxOutputBytes) {
        const remaining = Math.max(0, maxOutputBytes - stdout.length - stderr.length)
        stderr += s.slice(0, remaining)
        killedByOutput = true
        forceKillContainer(containerName)
        try { child.kill('SIGKILL') } catch {}
      } else {
        stderr += s
      }
    })

    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({
        stdout: '',
        stderr: `Docker sandbox unavailable (${err.message}); code execution refused.`,
        exitCode: 1,
        executionTime: Date.now() - startTime,
        sandboxUnavailable: true,
      })
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)

      // Docker exits 125 when the docker daemon or container creation itself fails
      if (code === 125 && !killedByTimeout && !killedByOutput) {
        return resolve({
          stdout: '',
          stderr: stderr.trim() || 'Docker sandbox failed to start container; code execution refused.',
          exitCode: 1,
          executionTime: Date.now() - startTime,
          sandboxUnavailable: true,
        })
      }

      if (killedByTimeout) {
        stderr = `${stderr}\nExecution timed out (${timeout}ms limit)`.trim()
      } else if (killedByOutput) {
        stderr = `${stderr}\nOutput limit exceeded (${maxOutputBytes} bytes)`.trim()
      }

      resolve({
        stdout,
        stderr,
        exitCode: killedByTimeout ? 124 : (killedByOutput ? 1 : (code ?? 1)),
        executionTime: Date.now() - startTime,
      })
    })

    child.stdin.on('error', () => {})
    if (inputStreamBuffer && inputStreamBuffer.length > 0) {
      child.stdin.write(inputStreamBuffer)
    }
    child.stdin.end()
  })
}

export async function executeCode({ code, language, stdin = '' }) {
  if (!SUPPORTED_EXEC_LANGUAGES.includes(language)) {
    return {
      stdout: '',
      stderr: `Unsupported language: ${language}. Supported: ${SUPPORTED_EXEC_LANGUAGES.join(', ')}`,
      exitCode: 1,
      executionTime: 0,
      error: `Unsupported language: ${language}`,
    }
  }

  const safeCode = String(code || '').slice(0, MAX_CODE_BYTES)
  if (!safeCode.trim()) {
    return { stdout: '', stderr: 'No code to execute.', exitCode: 1, executionTime: 0, error: 'No code to execute.' }
  }

  const runnerUrl = (process.env.RUNNER_URL || '').trim().replace(/\/+$/, '')
  if (runnerUrl) {
    try {
      const controller = new AbortController()
      const t = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS + 5000)
      const rRes = await fetch(`${runnerUrl}/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.RUNNER_SECRET ? { Authorization: `Bearer ${process.env.RUNNER_SECRET}` } : {}),
        },
        body: JSON.stringify({ code: safeCode, language, stdin: String(stdin || '').slice(0, MAX_STDIN_BYTES) }),
        signal: controller.signal,
      })
      clearTimeout(t)
      if (!rRes.ok) {
        return {
          stdout: '',
          stderr: 'Docker sandbox unavailable: Code execution is not available.',
          exitCode: 1,
          executionTime: 0,
          error: 'Code execution is not available',
        }
      }
      return await rRes.json()
    } catch {
      return {
        stdout: '',
        stderr: 'Docker sandbox unavailable: Code execution is not available.',
        exitCode: 1,
        executionTime: 0,
        error: 'Code execution is not available',
      }
    }
  }

  const image = getImageForLanguage(language)
  let shellCmd = ''
  if (language === 'javascript') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.js && printf '%s' '${NODE_GLOBALS_SHIM_B64}' | base64 -d > /tmp/collabos-globals.cjs && exec node --require /tmp/collabos-globals.cjs /work/main.js`
  } else if (language === 'typescript') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.ts && printf '%s' '${NODE_GLOBALS_SHIM_B64}' | base64 -d > /tmp/collabos-globals.cjs && exec node --require /tmp/collabos-globals.cjs /work/main.ts`
  } else if (language === 'python') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.py && exec python3 -u /work/main.py`
  } else if (language === 'c') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.c && gcc /work/main.c -O2 -lm -o /work/main.out && exec /work/main.out`
  } else if (language === 'cpp') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.cpp && g++ -std=c++17 /work/main.cpp -O2 -o /work/main.out && exec /work/main.out`
  }

  const codeB64 = Buffer.from(safeCode, 'utf8').toString('base64')
  const safeStdin = Buffer.from(String(stdin || '').slice(0, MAX_STDIN_BYTES), 'utf8')
  const header = Buffer.from(`${codeB64}\n`, 'utf8')
  const payload = Buffer.concat([header, safeStdin])

  const res = await runDockerContainer(image, shellCmd, payload, {
    timeout: DEFAULT_TIMEOUT_MS,
    maxOutputBytes: MAX_OUTPUT_BYTES,
  })
  return {
    stdout: res.stdout,
    stderr: res.stderr,
    exitCode: res.exitCode,
    executionTime: res.executionTime,
    error: res.sandboxUnavailable ? res.stderr : null,
  }
}

function normalizeOutput(str) {
  return String(str || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()
}

const NODE_TEST_HARNESS = `
const fs = require('fs');
const { spawnSync } = require('child_process');
const b64 = fs.readFileSync(0, 'utf8').trim();
const req = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
const cleanEnv = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: '/work', TMPDIR: '/tmp' };
const extMap = { javascript: 'js', typescript: 'ts', c: 'c', cpp: 'cpp' };
const srcPath = '/work/main.' + extMap[req.language];
fs.writeFileSync(srcPath, req.code);
fs.writeFileSync('/tmp/collabos-globals.cjs', Buffer.from('${NODE_GLOBALS_SHIM_B64}', 'base64'));
let cmd = 'node', args = ['--require', '/tmp/collabos-globals.cjs', srcPath];
if (req.language === 'c' || req.language === 'cpp') {
  const compiler = req.language === 'c' ? 'gcc' : 'g++';
  const compFlags = req.language === 'c' ? [srcPath, '-O2', '-lm', '-o', '/work/main.out'] : [srcPath, '-std=c++17', '-O2', '-o', '/work/main.out'];
  const comp = spawnSync(compiler, compFlags, { cwd: '/work', env: cleanEnv, timeout: 10000, maxBuffer: 65536, encoding: 'utf8' });
  if (comp.status !== 0) {
    process.stdout.write(JSON.stringify({ compileError: (comp.stderr || comp.stdout || 'Compilation failed').slice(0, 8192) }));
    process.exit(0);
  }
  cmd = '/work/main.out';
  args = [];
}
const outcomes = req.testCases.map((tc) => {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: '/work', env: cleanEnv, input: tc.input || '', timeout: 5000, maxBuffer: 65536, encoding: 'utf8' });
  const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
  const errStr = timedOut ? 'Execution timed out (5000ms limit)' : (r.stderr || (r.error ? r.error.message : ''));
  return {
    stdout: String(r.stdout || '').slice(0, 4096),
    stderr: String(errStr || '').slice(0, 2048),
    exitCode: timedOut ? 124 : (r.status ?? 1),
    executionTime: Date.now() - t0,
  };
});
process.stdout.write(JSON.stringify({ compileError: null, outcomes }));
`.trim()

const PYTHON_TEST_HARNESS = `
import base64, json, subprocess, sys, time
b64 = sys.stdin.read().strip()
req = json.loads(base64.b64decode(b64).decode('utf-8'))
with open('/work/main.py', 'w', encoding='utf-8') as f:
    f.write(req['code'])
clean_env = {'PATH': '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'HOME': '/work', 'TMPDIR': '/tmp'}
outcomes = []
for tc in req['testCases']:
    t0 = int(time.time() * 1000)
    try:
        p = subprocess.run(['python3', '/work/main.py'], cwd='/work', env=clean_env, input=tc.get('input', ''), text=True, capture_output=True, timeout=5)
        outcomes.append({
            'stdout': (p.stdout or '')[:4096],
            'stderr': (p.stderr or '')[:2048],
            'exitCode': p.returncode,
            'executionTime': int(time.time() * 1000) - t0,
        })
    except subprocess.TimeoutExpired as e:
        outcomes.append({
            'stdout': (e.stdout or '')[:4096] if isinstance(e.stdout, str) else '',
            'stderr': 'Execution timed out (5000ms limit)',
            'exitCode': 124,
            'executionTime': int(time.time() * 1000) - t0,
        })
print(json.dumps({'compileError': None, 'outcomes': outcomes}))
`.trim()

export async function runTestCases({ code, language, testCases, includeHiddenDetails = false }) {
  const safeTests = Array.isArray(testCases) ? testCases : []
  if (!SUPPORTED_EXEC_LANGUAGES.includes(language)) {
    return { passed: 0, total: safeTests.length, compileError: `Unsupported language: ${language}`, results: [] }
  }

  const safeCode = String(code || '').slice(0, MAX_CODE_BYTES)
  if (!safeCode.trim()) {
    return {
      passed: 0,
      total: safeTests.length,
      compileError: 'No code to execute.',
      results: safeTests.map((tc) => ({
        id: tc.id,
        passed: false,
        isHidden: !!tc.isHidden,
        input: tc.isHidden && !includeHiddenDetails ? '[Hidden]' : (tc.input || ''),
        expectedOutput: tc.isHidden && !includeHiddenDetails ? '[Hidden]' : (tc.expectedOutput || ''),
        actualOutput: '',
        stderr: 'No code to execute.',
        executionTime: 0,
      })),
    }
  }

  const runnerUrl = (process.env.RUNNER_URL || '').trim().replace(/\/+$/, '')
  if (runnerUrl) {
    try {
      const controller = new AbortController()
      const t = setTimeout(() => controller.abort(), 70_000)
      const rRes = await fetch(`${runnerUrl}/run-tests`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.RUNNER_SECRET ? { Authorization: `Bearer ${process.env.RUNNER_SECRET}` } : {}),
        },
        body: JSON.stringify({ code: safeCode, language, testCases: safeTests, includeHiddenDetails }),
        signal: controller.signal,
      })
      clearTimeout(t)
      if (!rRes.ok) {
        return { passed: 0, total: safeTests.length, compileError: 'Code execution is not available', results: [] }
      }
      return await rRes.json()
    } catch {
      return { passed: 0, total: safeTests.length, compileError: 'Code execution is not available', results: [] }
    }
  }

  const image = getImageForLanguage(language)
  const payloadObj = {
    code: safeCode,
    language,
    testCases: safeTests.map((tc) => ({ input: String(tc.input || '').slice(0, MAX_STDIN_BYTES) })),
  }
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64')

  const isPython = language === 'python'
  const harnessCode = isPython ? PYTHON_TEST_HARNESS : NODE_TEST_HARNESS
  const harnessB64 = Buffer.from(harnessCode, 'utf8').toString('base64')
  const runnerFile = isPython ? '/tmp/runner.py' : '/tmp/runner.js'
  const runnerBin = isPython ? 'python3' : 'node'
  const shellCmd = `printf '%s' '${harnessB64}' | base64 -d > ${runnerFile} && exec ${runnerBin} ${runnerFile}`

  const totalTimeout = Math.min(60_000, Math.max(12_000, safeTests.length * 5500 + 6000))
  const dynamicOutputCap = Math.max(64_000, Math.min(1_024_000, safeTests.length * 8192 + 32_768))
  const res = await runDockerContainer(image, shellCmd, Buffer.from(`${payloadB64}\n`, 'utf8'), {
    timeout: totalTimeout,
    maxOutputBytes: dynamicOutputCap,
  })

  if (res.sandboxUnavailable || res.exitCode !== 0) {
    const errMsg = res.stderr || 'Sandbox test execution failed'
    return {
      passed: 0,
      total: safeTests.length,
      compileError: errMsg,
      results: safeTests.map((tc) => {
        const hide = !!tc.isHidden && !includeHiddenDetails
        return {
          id: tc.id,
          passed: false,
          isHidden: !!tc.isHidden,
          input: hide ? '[Hidden]' : (tc.input || ''),
          expectedOutput: hide ? '[Hidden]' : (tc.expectedOutput || ''),
          actualOutput: '',
          stderr: hide ? 'Execution failed' : errMsg,
          executionTime: 0,
        }
      }),
    }
  }

  let parsed
  try {
    parsed = JSON.parse(res.stdout.trim())
  } catch {
    const errMsg = res.stderr || 'Malformed runner output'
    return { passed: 0, total: safeTests.length, compileError: errMsg, results: [] }
  }

  if (parsed.compileError) {
    return {
      passed: 0,
      total: safeTests.length,
      compileError: parsed.compileError,
      results: safeTests.map((tc) => {
        const hide = !!tc.isHidden && !includeHiddenDetails
        return {
          id: tc.id,
          passed: false,
          isHidden: !!tc.isHidden,
          input: hide ? '[Hidden]' : (tc.input || ''),
          expectedOutput: hide ? '[Hidden]' : (tc.expectedOutput || ''),
          actualOutput: '',
          stderr: hide ? 'Compilation failed' : parsed.compileError,
          executionTime: 0,
        }
      }),
    }
  }

  const results = []
  let passed = 0
  for (let i = 0; i < safeTests.length; i++) {
    const tc = safeTests[i]
    const out = parsed.outcomes?.[i] || { stdout: '', stderr: 'Missing result', exitCode: 1, executionTime: 0 }
    const actual = normalizeOutput(out.stdout)
    const expected = normalizeOutput(tc.expectedOutput)
    const ok = out.exitCode === 0 && actual === expected
    if (ok) passed++

    const hide = !!tc.isHidden && !includeHiddenDetails
    results.push({
      id: tc.id,
      passed: ok,
      isHidden: !!tc.isHidden,
      input: hide ? '[Hidden]' : (tc.input || ''),
      expectedOutput: hide ? '[Hidden]' : (tc.expectedOutput || ''),
      actualOutput: hide ? (ok ? '[Passed]' : '[Mismatch]') : String(out.stdout || '').trim(),
      stderr: hide ? (out.stderr ? 'Runtime error' : '') : String(out.stderr || ''),
      executionTime: out.executionTime || 0,
    })
  }

  return { passed, total: safeTests.length, compileError: null, results }
}
