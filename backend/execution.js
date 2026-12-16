import { spawn } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
import os from 'os'

const MAX_CODE_BYTES = 50_000
const MAX_OUTPUT_BYTES = 256_000
const DEFAULT_TIMEOUT_MS = 8000

export const SUPPORTED_EXEC_LANGUAGES = ['javascript', 'typescript', 'python', 'c', 'cpp', 'shell']

function runProcess(cmd, args, { cwd, stdin = '', timeout = DEFAULT_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    const startTime = Date.now()
    const child = spawn(cmd, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: cwd,
        TMPDIR: cwd,
        NODE_NO_WARNINGS: '1',
      },
    })

    let stdout = ''
    let stderr = ''
    let killedByTimeout = false

    const timer = setTimeout(() => {
      killedByTimeout = true
      child.kill('SIGKILL')
    }, timeout)

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += chunk.toString()
      }
    })

    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += chunk.toString()
      }
    })

    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({
        stdout,
        stderr: stderr ? `${stderr}\n${err.message}` : err.message,
        exitCode: 1,
        executionTime: Date.now() - startTime,
      })
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      if (killedByTimeout) {
        stderr = `${stderr}\nExecution timed out (${timeout}ms limit)`.trim()
      }
      resolve({
        stdout,
        stderr,
        exitCode: killedByTimeout ? 124 : (code ?? 1),
        executionTime: Date.now() - startTime,
      })
    })

    if (stdin) {
      child.stdin.write(stdin)
    }
    child.stdin.end()
  })
}

async function prepareProgram(tmpDir, code, language) {
  const safeCode = (code || '').slice(0, MAX_CODE_BYTES)
  if (!safeCode.trim()) {
    return { error: 'No code to execute.' }
  }

  if (language === 'javascript') {
    const filePath = path.join(tmpDir, 'main.js')
    await fs.writeFile(filePath, safeCode)
    return { cmd: 'node', args: [filePath] }
  }

  if (language === 'typescript') {
    const filePath = path.join(tmpDir, 'main.ts')
    await fs.writeFile(filePath, safeCode)
    // Node 26 supports TypeScript natively via type stripping
    return { cmd: 'node', args: [filePath] }
  }

  if (language === 'python') {
    const filePath = path.join(tmpDir, 'main.py')
    await fs.writeFile(filePath, safeCode)
    return { cmd: 'python3', args: [filePath] }
  }

  if (language === 'shell') {
    const filePath = path.join(tmpDir, 'main.sh')
    await fs.writeFile(filePath, safeCode)
    return { cmd: 'bash', args: [filePath] }
  }

  if (language === 'c' || language === 'cpp') {
    const ext = language === 'c' ? 'c' : 'cpp'
    const compiler = language === 'c' ? 'gcc' : 'g++'
    const srcPath = path.join(tmpDir, `main.${ext}`)
    const binPath = path.join(tmpDir, 'main.out')
    await fs.writeFile(srcPath, safeCode)
    const compileRes = await runProcess(compiler, [srcPath, '-O2', '-o', binPath], {
      cwd: tmpDir,
      timeout: 10000,
    })
    if (compileRes.exitCode !== 0) {
      return { compileError: compileRes }
    }
    return { cmd: binPath, args: [] }
  }

  return { error: `Unsupported language: ${language}` }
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

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'collabos-'))
  try {
    const prep = await prepareProgram(tmpDir, code, language)
    if (prep.error) {
      return { stdout: '', stderr: prep.error, exitCode: 1, executionTime: 0, error: prep.error }
    }
    if (prep.compileError) {
      return {
        stdout: prep.compileError.stdout,
        stderr: prep.compileError.stderr,
        exitCode: prep.compileError.exitCode,
        executionTime: prep.compileError.executionTime,
        error: null,
      }
    }

    const res = await runProcess(prep.cmd, prep.args, { cwd: tmpDir, stdin })
    return { ...res, error: null }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}

function normalizeOutput(str) {
  return String(str || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .trim()
}

export async function runTestCases({ code, language, testCases, includeHiddenDetails = false }) {
  if (!SUPPORTED_EXEC_LANGUAGES.includes(language)) {
    return { passed: 0, total: testCases.length, compileError: `Unsupported language: ${language}`, results: [] }
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'collabos-test-'))
  try {
    const prep = await prepareProgram(tmpDir, code, language)
    if (prep.error || prep.compileError) {
      const errMsg = prep.error || prep.compileError.stderr || 'Compilation failed'
      return {
        passed: 0,
        total: testCases.length,
        compileError: errMsg,
        results: testCases.map(tc => ({
          id: tc.id,
          passed: false,
          isHidden: !!tc.isHidden,
          input: tc.isHidden && !includeHiddenDetails ? '[Hidden]' : (tc.input || ''),
          expectedOutput: tc.isHidden && !includeHiddenDetails ? '[Hidden]' : (tc.expectedOutput || ''),
          actualOutput: '',
          stderr: errMsg,
          executionTime: 0,
        })),
      }
    }

    const results = []
    let passed = 0

    for (const tc of testCases) {
      const res = await runProcess(prep.cmd, prep.args, {
        cwd: tmpDir,
        stdin: tc.input || '',
        timeout: 5000,
      })

      const actual = normalizeOutput(res.stdout)
      const expected = normalizeOutput(tc.expectedOutput)
      const ok = res.exitCode === 0 && actual === expected
      if (ok) passed++

      const hide = !!tc.isHidden && !includeHiddenDetails
      results.push({
        id: tc.id,
        passed: ok,
        isHidden: !!tc.isHidden,
        input: hide ? '[Hidden]' : (tc.input || ''),
        expectedOutput: hide ? '[Hidden]' : (tc.expectedOutput || ''),
        actualOutput: hide ? (ok ? '[Passed]' : '[Mismatch]') : res.stdout.trim(),
        stderr: hide ? (res.stderr ? 'Runtime error' : '') : res.stderr,
        executionTime: res.executionTime,
      })
    }

    return { passed, total: testCases.length, compileError: null, results }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}
