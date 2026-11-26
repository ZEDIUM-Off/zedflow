---
description: Read before writing code, adding tests, or running quality, attestation, and pyramid gates.
---

# QA and testing

Zedflow enforces strict structural quality, OOP discipline, a 3-level test pyramid, and cryptographic test attestations.
Do not weaken any threshold, lint override, or pyramid invariant to pass a check.

## Bootstrap and verification commands

Use Node.js >=24.16.0 and pnpm >=12.18.0.
Run commands from the worktree root:

| Command | Purpose |
|---|---|
| `bash scripts/install.sh` | Install dependencies into `.artifacts/` and link workspace `node_modules`. |
| `bash scripts/install.sh --update-lockfile` | Update `pnpm-lock.yaml` only when intentionally changing dependencies. |
| `pnpm format` | Format workspace files with `vp fmt`. |
| `pnpm lint` | Run `vp check --deny-warnings` (formatting, oxlint, custom `zf` rules, type-aware lint). |
| `pnpm typecheck` | Run `tsc --noEmit` across all packages and tests. |
| `pnpm check` | Run `vp check --deny-warnings && tsc --noEmit && vp test run`. |
| `pnpm test:attest` | Run and attest repository tests into `tests/tests.lock.toon`. |
| `pnpm test:pyramid` | Verify `unit > business > repository > 0` across committed lockfiles. |

Keep downloaded dependencies and transient evidence under `.artifacts/`.

## OOP and code quality rules

- Put stateful behavior in classes with explicit constructors, hard-private `#` fields, `readonly` collaborators, and explicit `public` accessibility.
- Inject collaborators through small interfaces; prefer composition over inheritance.
- Keep data records, events, and options as TypeScript interfaces or types.
- Keep stateless transformations as module arrow functions (`zf/arrow-functions`).
- Keep XState definitions native (`setup().createMachine(...)`); never wrap XState in custom engine classes.
- Keep every `index.ts` restricted to re-exports only (`zf/index-exports-only`).
- Never add `oxlint-disable`, `eslint-disable`, `any`, or non-null assertions (`!`).
- Read [code-limits.md](code-limits.md) before splitting a module or class.

`tests/quality/workflows/` verifies dependency direction, Pi coding-agent isolation, zero disable directives, and every custom lint rule negatively and positively.

## 3-level test pyramid

Every feature follows three strict test levels:

| Level | Path pattern | Isolation rule |
|---|---|---|
| Unit | `packages/<pkg>/src/**/<name>.unit.test.ts` | Placed beside every non-`index.ts` source module; tests one unit directly. |
| Business | `packages/<pkg>/tests/<feature>/*.test.ts` | Imports ONLY the package itself, its declared `dependencies`/`devDependencies`, `node:*`, and `vite-plus`. |
| Repository | `tests/<feature>/{workflows,stories}/*.test.ts` | End-to-end cross-package workflows and architectural quality gates. |

Tests never call a real AI provider or send network requests to external services.

## Attestation and pyramid gates

`scripts/testing/attest.py` records a passing, complete run of a scope into `<scope>/tests.lock.toon` with SHA-256 hashes of every source, config, and test input:

```sh
python3 scripts/testing/attest.py <package>           # Attest one package (e.g. config, machines/agent)
python3 scripts/testing/attest.py <package> --check   # Verify lockfile without re-running tests
python3 scripts/testing/attest.py tests               # Attest repository tests
```

`scripts/testing/pyramid-gate.py` enforces all invariants for one package or the full repository:

```sh
python3 scripts/testing/pyramid-gate.py <package> --base <ref> [--committed]
python3 scripts/testing/pyramid-gate.py --repository
```

Each package gate verifies:
1. Declared dependencies match `<ref>` (no unapproved dependency drift).
2. Zero foreign imports outside the package and its declared dependencies.
3. `pnpm typecheck` and `pnpm lint` pass with zero warnings.
4. Fresh attestation succeeds for `<package>` and `tests`.
5. Per-package pyramid holds: `unit > business > 0`.
6. Prints `withoutUnit` listing any non-`index.ts` source module lacking a sibling `.unit.test.ts` for explicit review.

The repository gate (`--repository`) requires `unit > business > repository > 0` across all committed `tests.lock.toon` lockfiles.
