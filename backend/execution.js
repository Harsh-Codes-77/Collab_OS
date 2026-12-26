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

export function getRuntimeMemoryLimit() {
  return (process.env.EXEC_MEMORY_LIMIT || '').trim() || '128m'
}

export function getCompileMemoryLimit() {
  return (process.env.EXEC_COMPILE_MEMORY_LIMIT || '').trim() || '512m'
}

export function getImageForLanguage(language) {
  if (language === 'javascript' || language === 'typescript') {
    return (process.env.EXEC_IMAGE_NODE || '').trim() || 'node:22-alpine'
  }
  if (language === 'python') {
    return (process.env.EXEC_IMAGE_PYTHON || '').trim() || 'python:3.12-slim'
  }
  if (language === 'c' || language === 'cpp') {
    return (process.env.EXEC_IMAGE_CPP || '').trim() || 'collabos-sandbox-cpp:latest'
  }
  return null
}

let cachedSandboxImages = {
  checked: false,
  node: false,
  python: false,
  cpp: false,
}

export function getSandboxImagesStatus() {
  return {
    node: !!cachedSandboxImages.node,
    python: !!cachedSandboxImages.python,
    cpp: !!cachedSandboxImages.cpp,
  }
}

export function checkDockerImageExists(image, timeoutMs = 2500) {
  if (!image) return Promise.resolve(false)
  if (process.env.COLLABOS_SKIP_DOCKER_TESTS === '1' || process.env.DOCKER_UNAVAILABLE === '1') {
    return Promise.resolve(false)
  }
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
      child = spawn(getDockerBin(), ['image', 'inspect', image], {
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

export function checkLocalDockerAvailable(timeoutMs = 2000) {
  if (process.env.COLLABOS_SKIP_DOCKER_TESTS === '1' || process.env.DOCKER_UNAVAILABLE === '1') {
    return Promise.resolve(false)
  }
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

export async function checkSandboxImagesAvailable() {
  const dockerOk = await checkLocalDockerAvailable()
  if (!dockerOk) {
    cachedSandboxImages = { checked: true, node: false, python: false, cpp: false }
    return getSandboxImagesStatus()
  }
  const [node, python, cpp] = await Promise.all([
    checkDockerImageExists(getImageForLanguage('javascript')),
    checkDockerImageExists(getImageForLanguage('python')),
    checkDockerImageExists(getImageForLanguage('cpp')),
  ])
  cachedSandboxImages = { checked: true, node, python, cpp }
  return getSandboxImagesStatus()
}

export async function hasRequiredSandboxRuntime(languages = ['javascript']) {
  const dockerOk = await checkLocalDockerAvailable()
  if (!dockerOk) return { ok: false, reason: 'Docker daemon unavailable; skipping container sandbox test' }
  const uniqueImages = Array.from(new Set(languages.map((l) => getImageForLanguage(l)).filter(Boolean)))
  const checks = await Promise.all(uniqueImages.map(async (img) => ({ img, ok: await checkDockerImageExists(img) })))
  const missing = checks.filter((c) => !c.ok).map((c) => c.img)
  if (missing.length > 0) {
    return { ok: false, reason: `Required Docker image(s) missing locally (${missing.join(', ')}); skipping test` }
  }
  return { ok: true, reason: '' }
}

export async function checkSandboxStartup() {
  const runnerUrl = (process.env.RUNNER_URL || '').trim()
  const images = await checkSandboxImagesAvailable()
  if (!runnerUrl) {
    const dockerOk = await checkLocalDockerAvailable()
    if (dockerOk && !images.cpp) {
      const cppImg = getImageForLanguage('cpp')
      console.warn(`WARNING: C/C++ sandbox image "${cppImg}" is missing locally. Build it with "cd backend && npm run build:sandbox" (or "docker build -t ${cppImg} sandbox/cpp").`)
    }
  }
  return images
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

function forceKillContainer(containerName) {
  try {
    const killer = spawn(getDockerBin(), ['rm', '-f', containerName], {
      stdio: 'ignore',
      env: { PATH: process.env.PATH, DOCKER_HOST: process.env.DOCKER_HOST },
    })
    killer.on('error', () => {})
  } catch {}
}

function runDockerContainer(image, shellCmd, inputStreamBuffer, { timeout = DEFAULT_TIMEOUT_MS, maxOutputBytes = MAX_OUTPUT_BYTES, memoryLimit = getRuntimeMemoryLimit() } = {}) {
  return new Promise((resolve) => {
    const startTime = Date.now()
    const containerName = `collabos-exec-${uuidv4().slice(0, 12)}`
    const dockerBin = getDockerBin()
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
      } else if (code === 137) {
        const msg = `Memory limit exceeded (${memoryLimit})`
        stderr = stderr.trim() ? `${stderr.trim()}\n${msg}` : msg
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

async function compileCOrCpp({ code, language, image }) {
  const isCpp = language === 'cpp'
  const srcFile = isCpp ? '/work/main.cpp' : '/work/main.c'
  const shellCmd = isCpp
    ? `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > ${srcFile} && g++ -std=c++20 ${srcFile} -O2 -o /work/main.out && base64 /work/main.out | tr -d '\\n'`
    : `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > ${srcFile} && gcc ${srcFile} -O2 -lm -o /work/main.out && base64 /work/main.out | tr -d '\\n'`

  const codeB64 = Buffer.from(code, 'utf8').toString('base64')
  const compRes = await runDockerContainer(image, shellCmd, Buffer.from(`${codeB64}\n`, 'utf8'), {
    timeout: 25_000,
    maxOutputBytes: 16 * 1024 * 1024,
    memoryLimit: getCompileMemoryLimit(),
  })

  if (compRes.sandboxUnavailable) {
    return {
      ok: false,
      compileError: compRes.stderr || 'Docker sandbox unavailable; code execution refused.',
      warnings: '',
      executionTime: compRes.executionTime,
      sandboxUnavailable: true,
    }
  }
  if (compRes.exitCode !== 0) {
    const errMsg = compRes.stderr.trim() || compRes.stdout.trim() || 'Compilation failed'
    return {
      ok: false,
      compileError: errMsg,
      warnings: compRes.stderr.trim(),
      executionTime: compRes.executionTime,
      sandboxUnavailable: false,
    }
  }
  return {
    ok: true,
    binaryB64: compRes.stdout.trim(),
    warnings: compRes.stderr.trim(),
    executionTime: compRes.executionTime,
  }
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
  if (language === 'c' || language === 'cpp') {
    const comp = await compileCOrCpp({ code: safeCode, language, image })
    if (!comp.ok) {
      return {
        stdout: '',
        stderr: comp.compileError,
        warnings: comp.warnings || '',
        compileFailed: !comp.sandboxUnavailable,
        exitCode: 1,
        executionTime: comp.executionTime,
        error: comp.sandboxUnavailable ? comp.compileError : null,
      }
    }
    const runCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.out && chmod +x /work/main.out && exec /work/main.out`
    const safeStdin = Buffer.from(String(stdin || '').slice(0, MAX_STDIN_BYTES), 'utf8')
    const payload = Buffer.concat([Buffer.from(`${comp.binaryB64}\n`, 'utf8'), safeStdin])
    const runRes = await runDockerContainer(image, runCmd, payload, {
      timeout: DEFAULT_TIMEOUT_MS,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      memoryLimit: getRuntimeMemoryLimit(),
    })
    return {
      stdout: runRes.stdout,
      stderr: runRes.stderr,
      warnings: comp.warnings || '',
      compileFailed: false,
      exitCode: runRes.exitCode,
      executionTime: comp.executionTime + runRes.executionTime,
      error: runRes.sandboxUnavailable ? runRes.stderr : null,
    }
  }

  let shellCmd = ''
  if (language === 'javascript') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.js && printf '%s' '${NODE_GLOBALS_SHIM_B64}' | base64 -d > /tmp/collabos-globals.cjs && exec node --require /tmp/collabos-globals.cjs /work/main.js`
  } else if (language === 'typescript') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.ts && printf '%s' '${NODE_GLOBALS_SHIM_B64}' | base64 -d > /tmp/collabos-globals.cjs && exec node --no-warnings --experimental-transform-types --require /tmp/collabos-globals.cjs /work/main.ts`
  } else if (language === 'python') {
    shellCmd = `IFS= read -r b64 && printf '%s' "$b64" | base64 -d > /work/main.py && exec python3 -u /work/main.py`
  }

  const codeB64 = Buffer.from(safeCode, 'utf8').toString('base64')
  const safeStdin = Buffer.from(String(stdin || '').slice(0, MAX_STDIN_BYTES), 'utf8')
  const header = Buffer.from(`${codeB64}\n`, 'utf8')
  const payload = Buffer.concat([header, safeStdin])

  const res = await runDockerContainer(image, shellCmd, payload, {
    timeout: DEFAULT_TIMEOUT_MS,
    maxOutputBytes: MAX_OUTPUT_BYTES,
    memoryLimit: getRuntimeMemoryLimit(),
  })
  return {
    stdout: res.stdout,
    stderr: res.stderr,
    warnings: '',
    compileFailed: false,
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
const memLimit = req.memoryLimit || '128m';
let cmd = 'node', args = [];
if (req.binaryB64) {
  fs.writeFileSync('/work/main.out', Buffer.from(req.binaryB64, 'base64'));
  fs.chmodSync('/work/main.out', 0o755);
  cmd = '/work/main.out';
  args = [];
} else {
  const extMap = { javascript: 'js', typescript: 'ts', c: 'c', cpp: 'cpp' };
  const srcPath = '/work/main.' + extMap[req.language];
  fs.writeFileSync(srcPath, req.code);
  fs.writeFileSync('/tmp/collabos-globals.cjs', Buffer.from('${NODE_GLOBALS_SHIM_B64}', 'base64'));
  if (req.language === 'typescript') {
    args = ['--no-warnings', '--experimental-transform-types', '--require', '/tmp/collabos-globals.cjs', srcPath];
  } else if (req.language === 'c' || req.language === 'cpp') {
    const compiler = req.language === 'c' ? 'gcc' : 'g++';
    const compFlags = req.language === 'c' ? [srcPath, '-O2', '-lm', '-o', '/work/main.out'] : [srcPath, '-std=c++20', '-O2', '-o', '/work/main.out'];
    const comp = spawnSync(compiler, compFlags, { cwd: '/work', env: cleanEnv, timeout: 15000, maxBuffer: 65536, encoding: 'utf8' });
    if (comp.status !== 0) {
      process.stdout.write(JSON.stringify({ compileError: (comp.stderr || comp.stdout || 'Compilation failed').slice(0, 8192) }));
      process.exit(0);
    }
    cmd = '/work/main.out';
    args = [];
  } else {
    args = ['--require', '/tmp/collabos-globals.cjs', srcPath];
  }
}
const outcomes = req.testCases.map((tc) => {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: '/work', env: cleanEnv, input: tc.input || '', timeout: 5000, maxBuffer: 65536, encoding: 'utf8' });
  const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
  const oomKilled = !timedOut && (r.signal === 'SIGKILL' || r.status === 137);
  const errStr = timedOut
    ? 'Execution timed out (5000ms limit)'
    : oomKilled
      ? ((r.stderr || '').trim() ? (r.stderr.trim() + '\\nMemory limit exceeded (' + memLimit + ')') : ('Memory limit exceeded (' + memLimit + ')'))
      : (r.stderr || (r.error ? r.error.message : ''));
  return {
    stdout: String(r.stdout || '').slice(0, 4096),
    stderr: String(errStr || '').slice(0, 2048),
    exitCode: timedOut ? 124 : (oomKilled ? 137 : (r.status ?? 1)),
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
mem_limit = req.get('memoryLimit', '128m')
outcomes = []
for tc in req['testCases']:
    t0 = int(time.time() * 1000)
    try:
        inp_bytes = str(tc.get('input', '') or '').encode('utf-8', errors='replace')
        p = subprocess.run(['python3', '/work/main.py'], cwd='/work', env=clean_env, input=inp_bytes, capture_output=True, timeout=5)
        out_s = (p.stdout or b'').decode('utf-8', errors='replace')
        err_s = (p.stderr or b'').decode('utf-8', errors='replace')
        code = p.returncode
        if code in (-9, 137):
            code = 137
            msg = 'Memory limit exceeded (' + mem_limit + ')'
            err_s = (err_s.strip() + '\\n' + msg).strip() if err_s.strip() else msg
        outcomes.append({
            'stdout': out_s[:4096],
            'stderr': err_s[:2048],
            'exitCode': code,
            'executionTime': int(time.time() * 1000) - t0,
        })
    except subprocess.TimeoutExpired as e:
        raw_out = e.stdout if e.stdout is not None else b''
        if isinstance(raw_out, bytes):
            out_s = raw_out.decode('utf-8', errors='replace')
        else:
            out_s = str(raw_out)
        outcomes.append({
            'stdout': out_s[:4096],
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
  let compiledBinaryB64 = null
  let compileWarnings = ''
  if (language === 'c' || language === 'cpp') {
    const comp = await compileCOrCpp({ code: safeCode, language, image })
    if (!comp.ok) {
      return {
        passed: 0,
        total: safeTests.length,
        compileError: comp.compileError,
        warnings: comp.warnings || '',
        results: safeTests.map((tc) => {
          const hide = !!tc.isHidden && !includeHiddenDetails
          return {
            id: tc.id,
            passed: false,
            isHidden: !!tc.isHidden,
            input: hide ? '[Hidden]' : (tc.input || ''),
            expectedOutput: hide ? '[Hidden]' : (tc.expectedOutput || ''),
            actualOutput: '',
            stderr: hide ? 'Compilation failed' : comp.compileError,
            executionTime: 0,
          }
        }),
      }
    }
    compiledBinaryB64 = comp.binaryB64
    compileWarnings = comp.warnings || ''
  }

  const runtimeMem = getRuntimeMemoryLimit()
  const payloadObj = {
    code: compiledBinaryB64 ? '' : safeCode,
    binaryB64: compiledBinaryB64,
    language,
    memoryLimit: runtimeMem,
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
    memoryLimit: runtimeMem,
  })

  if (res.sandboxUnavailable || res.exitCode !== 0) {
    const errMsg = res.stderr || 'Sandbox test execution failed'
    return {
      passed: 0,
      total: safeTests.length,
      compileError: errMsg,
      warnings: compileWarnings,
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
    return { passed: 0, total: safeTests.length, compileError: errMsg, warnings: compileWarnings, results: [] }
  }

  if (parsed.compileError) {
    return {
      passed: 0,
      total: safeTests.length,
      compileError: parsed.compileError,
      warnings: compileWarnings,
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

  return { passed, total: safeTests.length, compileError: null, warnings: compileWarnings, results }
}
