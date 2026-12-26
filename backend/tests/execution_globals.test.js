import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { executeCode, runTestCases, hasRequiredSandboxRuntime } from '../execution.js'

const NODE_RUNTIME = await hasRequiredSandboxRuntime(['javascript', 'typescript'])
const ALL_RUNTIMES = await hasRequiredSandboxRuntime(['javascript', 'typescript', 'python', 'c', 'cpp'])

describe('Execution runtime shims (prompt/alert/confirm, prompt-sync, C -lm, C++20)', () => {
  it('JS: prompt(), alert(), confirm() work with stdin instead of throwing ReferenceError', { skip: !NODE_RUNTIME.ok && NODE_RUNTIME.reason }, async () => {
    const res = await executeCode({
      language: 'javascript',
      code: [
        "const num1 = parseFloat(prompt('First number: '));",
        "const num2 = parseFloat(prompt('Second number: '));",
        'alert(num1 + num2);',
        "console.log(confirm('Continue?'));",
      ].join('\n'),
      stdin: '12.5\n7.5\nno\n',
    })
    assert.equal(res.exitCode, 0, `Expected exitCode 0, got ${res.exitCode}, stderr=${res.stderr}`)
    assert.equal(res.stdout.trim(), '20\nfalse')
  })

  it('JS: prompt() with default fallback and require("prompt-sync")() work when stdin is empty', { skip: !NODE_RUNTIME.ok && NODE_RUNTIME.reason }, async () => {
    const res = await executeCode({
      language: 'javascript',
      code: [
        "const p = require('prompt-sync')();",
        "const name = p('Name: ', 'Harsh');",
        'console.log("Hi " + name);',
        "console.log(String(prompt('Missing:') === ''));",
      ].join('\n'),
      stdin: '',
    })
    assert.equal(res.exitCode, 0, `Expected exitCode 0, got ${res.exitCode}, stderr=${res.stderr}`)
    assert.equal(res.stdout.trim(), 'Hi Harsh\ntrue')
  })

  it('TS & runTestCases: TypeScript and test runner support prompt() and alert()', { skip: !NODE_RUNTIME.ok && NODE_RUNTIME.reason }, async () => {
    const tsRes = await executeCode({
      language: 'typescript',
      code: "const n: number = Number(prompt('Enter n:')); alert(n * 2);",
      stdin: '21\n',
    })
    assert.equal(tsRes.exitCode, 0, `Expected exitCode 0, got ${tsRes.exitCode}, stderr=${tsRes.stderr}`)
    assert.equal(tsRes.stdout.trim(), '42')

    const tcRes = await runTestCases({
      language: 'javascript',
      code: "const a = Number(prompt('a')); const b = Number(prompt('b')); console.log(a + b);",
      testCases: [
        { id: 't1', input: '3\n4\n', expectedOutput: '7', isHidden: false },
        { id: 't2', input: '10\n-2\n', expectedOutput: '8', isHidden: true },
      ],
    })
    assert.equal(tcRes.compileError, null)
    assert.equal(tcRes.passed, 2)
  })

  it('C & C++20 & Python: compile/execute cleanly in /work (exec tmpfs) with -lm and -std=c++20', { skip: !ALL_RUNTIMES.ok && ALL_RUNTIMES.reason }, async () => {
    const cRes = await executeCode({
      language: 'c',
      code: '#include <stdio.h>\n#include <math.h>\nint main() { double x = 16.0; printf("%.0f\\n", sqrt(x)); return 0; }',
      stdin: '',
    })
    assert.equal(cRes.exitCode, 0, `Expected C exitCode 0, stderr=${cRes.stderr}`)
    assert.equal(cRes.stdout.trim(), '4')

    const cppRes = await executeCode({
      language: 'cpp',
      code: '#include <iostream>\n#include <optional>\nint main() { std::optional<int> v = 99; std::cout << *v << "\\n"; return 0; }',
      stdin: '',
    })
    assert.equal(cppRes.exitCode, 0, `Expected C++ exitCode 0, stderr=${cppRes.stderr}`)
    assert.equal(cppRes.stdout.trim(), '99')

    const pyRes = await executeCode({
      language: 'python',
      code: 'name = input()\nprint(f"Hello {name}")',
      stdin: 'Harsh\n',
    })
    assert.equal(pyRes.exitCode, 0, `Expected Python exitCode 0, stderr=${pyRes.stderr}`)
    assert.equal(pyRes.stdout.trim(), 'Hello Harsh')
  })
})
