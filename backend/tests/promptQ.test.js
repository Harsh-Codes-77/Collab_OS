import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { executeCode, runTestCases, checkLocalDockerAvailable } from '../execution.js'
import { startTestServer, createTempDbPath, cleanupDbFiles } from './helpers/testServer.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '../..')

const SKIP_DOCKER = process.env.COLLABOS_SKIP_DOCKER_TESTS === '1' || process.env.DOCKER_UNAVAILABLE === '1'
const HAS_DOCKER = !SKIP_DOCKER && (await checkLocalDockerAvailable())

function hasImage(img) {
  if (!HAS_DOCKER) return false
  const res = spawnSync(process.env.DOCKER_BIN || 'docker', ['image', 'inspect', img], { stdio: 'ignore', timeout: 3000 })
  return res.status === 0
}

const NODE_IMG = process.env.EXEC_IMAGE_NODE || 'node:22-alpine'
const PY_IMG = process.env.EXEC_IMAGE_PYTHON || 'python:3.12-slim'
const CPP_IMG = process.env.EXEC_IMAGE_CPP || 'collabos-sandbox-cpp:latest'

const HAS_NODE_IMG = hasImage(NODE_IMG)
const HAS_PY_IMG = hasImage(PY_IMG)
const HAS_CPP_IMG = hasImage(CPP_IMG)

describe('Prompt Q: Code execution, TypeScript transform-types, C++20/bits, OOM 137, Python UTF-8, warnings & sandbox setup', () => {
  it('Q1 & Q6 & Q8: C++ <bits/stdc++.h>, vector, sort, getline & C++20 concepts/std::format compile and run; 1GB runtime alloc still killed with 137 Memory limit exceeded', {
    skip: !HAS_CPP_IMG && `Docker or C++ sandbox image "${CPP_IMG}" unavailable; skipping`,
  }, async () => {
    const cppBits = [
      '#include <bits/stdc++.h>',
      '#include <format>',
      'template <typename T> concept IntLike = std::integral<T>;',
      'template <IntLike T> T addOne(T v) { return v + 1; }',
      'int main() {',
      '  std::string line;',
      '  std::getline(std::cin, line);',
      '  std::vector<int> a = {30, 10, 20};',
      '  std::sort(a.begin(), a.end());',
      '  std::cout << std::format("{}:{},{},{}:{}", line, a[0], a[1], a[2], addOne(41)) << "\\n";',
      '  return 0;',
      '}',
    ].join('\n')

    const res = await executeCode({ language: 'cpp', code: cppBits, stdin: 'nums\n' })
    assert.equal(res.exitCode, 0, `Expected C++ bits+C++20 compile/run success, got exit=${res.exitCode}, stderr=${res.stderr}`)
    assert.equal(res.stdout.trim(), 'nums:10,20,30:42')

    const tcRes = await runTestCases({
      language: 'cpp',
      code: cppBits,
      testCases: [{ id: '1', input: 'tc\n', expectedOutput: 'tc:10,20,30:42', isHidden: false }],
    })
    assert.equal(tcRes.compileError, null, `runTestCases C++ bits compileError: ${tcRes.compileError}`)
    assert.equal(tcRes.passed, 1)

    // Runtime memory bomb (~512MB > 128m runtime limit) must still be killed with clear 128m OOM message
    const oomCode = [
      '#include <cstdlib>',
      '#include <cstring>',
      'int main() {',
      '  size_t sz = 512ULL * 1024 * 1024;',
      '  volatile char *p = (char*)malloc(sz);',
      '  if (!p) return 2;',
      '  for (size_t i = 0; i < sz; i += 4096) p[i] = 1;',
      '  return 0;',
      '}',
    ].join('\n')
    const oomRes = await executeCode({ language: 'cpp', code: oomCode, stdin: '' })
    assert.equal(oomRes.exitCode, 137, `Expected exit 137 for OOM kill, got ${oomRes.exitCode}, stderr=${oomRes.stderr}`)
    assert.match(oomRes.stderr, /Memory limit exceeded \(128m\)/i)
  })

  it('Q2: TypeScript enum, namespace, constructor(public x), interface, generics & stdin run in executeCode and runTestCases', {
    skip: !HAS_NODE_IMG && `Docker or Node image "${NODE_IMG}" unavailable; skipping`,
  }, async () => {
    const tsCode = [
      'enum Role { Student = "STU", Teacher = "TCH" }',
      'namespace MathUtil { export function dbl(n: number): number { return n * 2; } }',
      'interface Tagged<T> { value: T }',
      'class Box {',
      '  constructor(public x: number) {}',
      '}',
      'function wrap<T>(v: T): Tagged<T> { return { value: v }; }',
      'const inp = Number(prompt("n:") || "0");',
      'const b = new Box(MathUtil.dbl(inp));',
      'console.log(`${Role.Student}:${wrap(b.x).value}`);',
    ].join('\n')

    const res = await executeCode({ language: 'typescript', code: tsCode, stdin: '21\n' })
    assert.equal(res.exitCode, 0, `TS transform-types failed: stderr=${res.stderr}`)
    assert.equal(res.stdout.trim(), 'STU:42')
    assert.equal((res.stderr || '').trim(), '', 'TS run should not fail or emit warnings to stderr')

    const tcRes = await runTestCases({
      language: 'typescript',
      code: tsCode,
      testCases: [
        { id: '1', input: '5\n', expectedOutput: 'STU:10', isHidden: false },
        { id: '2', input: '12\n', expectedOutput: 'STU:24', isHidden: true },
      ],
    })
    assert.equal(tcRes.compileError, null, `TS runTestCases error: ${tcRes.compileError}`)
    assert.equal(tcRes.passed, 2)
  })

  it('Q3: .env.example defines EXEC_* vars matching backend/execution.js (no SANDBOX_IMAGE_*)', () => {
    const envEx = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8')
    const execJs = fs.readFileSync(path.join(ROOT_DIR, 'backend/execution.js'), 'utf8')

    assert.equal(/SANDBOX_IMAGE_/.test(envEx), false, '.env.example must not use stale SANDBOX_IMAGE_* names')
    for (const required of ['EXEC_IMAGE_NODE', 'EXEC_IMAGE_PYTHON', 'EXEC_IMAGE_CPP', 'EXEC_MEMORY_LIMIT', 'EXEC_CPU_LIMIT', 'EXEC_PIDS_LIMIT']) {
      assert.match(envEx, new RegExp(`^${required}=`, 'm'), `.env.example must define ${required}`)
    }

    const execVars = Array.from(envEx.matchAll(/^(EXEC_[A-Z0-9_]+)=/gm)).map((m) => m[1])
    assert.ok(execVars.length >= 6)
    for (const varName of execVars) {
      assert.ok(execJs.includes(varName), `backend/execution.js must read env var ${varName} declared in .env.example`)
    }
  })

  it('Q4: sandbox/cpp/Dockerfile, npm run build:sandbox, README First-time setup, /api/health sandboxImages & missing image startup warning', async (t) => {
    const dockerfilePath = path.join(ROOT_DIR, 'sandbox/cpp/Dockerfile')
    assert.equal(fs.existsSync(dockerfilePath), true, 'sandbox/cpp/Dockerfile must exist')
    const dfSrc = fs.readFileSync(dockerfilePath, 'utf8')
    assert.match(dfSrc, /g\+\+|gcc/i)
    assert.match(dfSrc, /node/i)

    const backendPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'backend/package.json'), 'utf8'))
    assert.ok(backendPkg.scripts?.['build:sandbox'], 'backend/package.json must define build:sandbox script')

    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8')
    assert.match(readme, /First-time setup/i)
    assert.match(readme, /build:sandbox/i)

    const dbPath = createTempDbPath('collabos-prompt-q4')
    t.after(() => cleanupDbFiles(dbPath))
    const srv = await startTestServer({
      DB_PATH: dbPath,
      EXEC_IMAGE_CPP: 'nonexistent-collabos-cpp-img:missing',
      AI_EMBED_PROVIDER: 'local-hash',
    })
    t.after(() => srv.stop())

    const health = await (await fetch(`${srv.baseUrl}/api/health`)).json()
    assert.equal(typeof health.sandboxImages, 'object', '/api/health must expose sandboxImages object')
    assert.equal(typeof health.sandboxImages.node, 'boolean')
    assert.equal(typeof health.sandboxImages.python, 'boolean')
    assert.equal(health.sandboxImages.cpp, false, 'Missing EXEC_IMAGE_CPP must report false in sandboxImages.cpp')

    if (HAS_DOCKER) {
      assert.match(srv.getLogs(), /build:sandbox|sandbox\/cpp/i, 'Startup must warn with build command when C++ image is missing')
    }
  })

  it('Q5: Python test harness handles non-UTF8 binary stdout using errors=replace without crashing', {
    skip: !HAS_PY_IMG && `Docker or Python image "${PY_IMG}" unavailable; skipping`,
  }, async () => {
    const pyBinaryCode = [
      'import sys',
      "sys.stdout.buffer.write(b'\\xff\\xfehello\\n')",
      'sys.stdout.buffer.flush()',
    ].join('\n')

    const res = await runTestCases({
      language: 'python',
      code: pyBinaryCode,
      testCases: [{ id: 'bin1', input: '', expectedOutput: 'expected', isHidden: false }],
    })
    assert.equal(res.compileError, null, `Non-UTF8 Python stdout must not crash harness with compileError: ${res.compileError}`)
    assert.equal(res.results.length, 1)
    assert.equal(res.results[0].passed, false)
    assert.ok(res.results[0].actualOutput.includes('hello'))
    assert.equal(/UnicodeDecodeError|Traceback/i.test(res.results[0].stderr || ''), false)
  })

  it('Q7: Docker-dependent tests skip cleanly (exit 0 with skipped > 0) when env flag makes Docker unavailable', () => {
    const childEnv = { ...process.env, COLLABOS_SKIP_DOCKER_TESTS: '1' }
    delete childEnv.NODE_TEST_CONTEXT
    const res = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'tests/execution_globals.test.js'], {
      cwd: path.join(ROOT_DIR, 'backend'),
      env: childEnv,
      encoding: 'utf8',
    })
    assert.equal(res.status, 0, `Expected skipped clean exit 0, got ${res.status}:\n${res.stdout}\n${res.stderr}`)
    assert.match(res.stdout, /skipped [1-9]/i, `Expected skipped > 0 in output:\n${res.stdout}`)
  })

  it('Q9 & Q10: Successful C run with compiler warning keeps stderr empty and populates warnings field; OutputConsole shows TypeScript note & warnings only on failure', {
    skip: !HAS_CPP_IMG && `Docker or C/C++ image "${CPP_IMG}" unavailable; skipping`,
  }, async () => {
    const warnC = [
      '#include <stdio.h>',
      '#warning "benign compiler warning"',
      'int main() { printf("OK\\n"); return 0; }',
    ].join('\n')

    const res = await executeCode({ language: 'c', code: warnC, stdin: '' })
    assert.equal(res.exitCode, 0)
    assert.equal(res.stdout.trim(), 'OK')
    assert.equal((res.stderr || '').trim(), '', 'Successful C run must not put compiler warnings into stderr error box')
    assert.match(res.warnings || '', /benign compiler warning/i, 'Compiler warnings must be returned in separate warnings field')

    const consoleUi = fs.readFileSync(path.join(ROOT_DIR, 'frontend/src/components/OutputConsole.jsx'), 'utf8')
    assert.match(consoleUi, /Types are not checked, code is only run\./)
    assert.match(consoleUi, /output\.warnings/)
  })
})
