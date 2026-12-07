import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { test } from 'vite-plus/test';
import { maxMachineConfigFunctionLines } from '../../../scripts/lint/rules/max-machine-config-function-lines.ts';

RuleTester.describe = (_name, run) => run();
RuleTester.it = (_name, run) => run();

const tester = new RuleTester();
const named = "import { createMachine as machine } from 'xstate';";
const callback = '() => {\nconst value = 1;\nreturn value;\n}';
const shortCallback = '() => {\nreturn 1;\n}';
const ruleName = 'max-machine-config-function-lines';
const message =
  'This machine config function has 4 lines. Maximum allowed is 3: name it outside the config.';

test('machine config traversal enforces callback line limits inside invariants and ensures blocks', () => {
  const validCode = `${named}\nconst namedInvariant = ${callback};\nmachine({ invariants: { named: namedInvariant, short: ${shortCallback} }, states: { ready: { ensures: { ok: ${shortCallback} } } } });`;
  const invalidCode = `${named}\nmachine({ invariants: { root: ${callback} }, states: { ready: { ensures: { post: ${callback} } } } });`;

  tester.run(ruleName, maxMachineConfigFunctionLines, {
    valid: [{ filename: 'machine.ts', code: validCode, options: [{ max: 3 }] }],
    invalid: [
      {
        filename: 'machine.ts',
        code: invalidCode,
        options: [{ max: 3 }],
        errors: [2, 5].map((line) => ({ message, line })),
      },
    ],
  });
});
