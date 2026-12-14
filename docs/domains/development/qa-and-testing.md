---
description: Read before you write tests or run quality, attestation, and pyramid gates.
---

# QA and testing

Code enforces structural quality, isolated tests, and cryptographic attestations.
Do not weaken thresholds, lint overrides, types, or pyramid invariants to pass validation.
Read the [code limits guide](code-limits.md) before splitting responsibilities.

## Setup and full validation

The operator checks runtime requirements in `package.json`.
The operator installs dependencies with `bash scripts/install.sh`.
The operator keeps transient evidence and downloaded dependencies under `.artifacts/`.
The agent runs `pnpm check` from the repository root before acceptance.
Code checks formatting, lint, types, and tests through that command.

## Test levels

| Level | Contract |
|---|---|
| Unit | Code tests each production module through its sibling `.unit.test.ts`. |
| Business | Code tests package behavior using only that package, declared dependencies, Node, and the test runner. |
| Repository | Code tests cross-package workflows under root `tests/`. |

Code keeps quality guardrails separate from repository workflow counts.
Tests never call real model providers or external services.
The agent uses source-named tests and preserves package dependency boundaries.

## Machine fakes

The operator creates a fresh `fakeMachine(machine, overrides)` for each execution.
Code returns the bound [machine](../product/terms/machine/TERM.md), top-level fakes, and child-specific fakes.
Code keeps scripted response queues and call recordings isolated per helper call.

```ts
import { fakeMachine, MachineTestHarness } from '@zf/kit';

const fake = fakeMachine(workflow, {
  children: {
    worker: {
      real: true,
      fakes: { modelResponses: [{ text: 'Result' }] },
    },
  },
});
const harness = new MachineTestHarness(fake.machine).start();
await harness.waitForDone();
harness.stop();
```

The operator supplies the registered child source name as the override key.
The operator supplies [actor](../product/terms/actor/TERM.md) logic directly to stub a child.
The operator selects `{ real: true, fakes }` to execute a real child with isolated model and tool fakes.
Code uses the native in-memory hierarchy for helper-driven child tests.
The agent uses `DurableRunner` with a filesystem backend for independent child persistence and recovery tests.

## Compile-time tool schemas

Code loads `zedflowToolSchemaPlugin()` through the root Vite configuration before test transformation.
The operator writes explicit JSON-representable TypeScript signatures for `defineTool` implementations.
Code derives both input and output schemas without runtime type reflection.
Code uses Node module hooks through `TsModuleLoader` outside Vite.
The operator supplies optional Zod overrides when extraction rejects an unsupported type.
Read the [kit methodology](kit-methodology.md) for runtime validation and formatting contracts.

The agent tests valid execution, invalid input, invalid output, and formatted model-visible results.
The agent includes filesystem recovery, native snapshot observation, independent traces, and recursive usage in cross-package workflows.

## Attestations

The agent regenerates attestations after the final source, configuration, and test edits.
Code refuses incomplete, skipped, failed, or changing-input runs.

```sh
for scope in config ai tools distribution client kit durable server tui cli machines machines/zf-agent tests; do
  python3 scripts/testing/attest.py "$scope" || exit 1
done
```

The agent checks freshness without rerunning tests through `python3 scripts/testing/attest.py <scope> --check`.
Code includes transitive workspace source inputs in each scope's digest.

## Pyramid gates

The agent runs `pnpm test:pyramid` after refreshing attestations.
Code requires `unit > business > repository > 0`.
Code reads committed `HEAD` lockfiles for the repository gate rather than working-tree edits.
The agent also compares refreshed working-tree counts before handing uncommitted changes to review.

The operator checks package isolation and dependency stability with the package gate:

```sh
python3 scripts/testing/pyramid-gate.py <package> --base <ref>
```

The operator selects `--committed` only when acceptance requires a clean working tree.
Code reports production modules without sibling unit tests for explicit review.
