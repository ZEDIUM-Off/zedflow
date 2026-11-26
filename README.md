# Zedflow

Zedflow runs durable XState machines and a coding agent from a CLI.
The operator starts runs, sends events, reviews machine proposals and resumes recorded work.

Zedflow is a **source-available pre-release** under [PolyForm Noncommercial 1.0.0](LICENSE), for noncommercial use only.
It is **not OSI open source**.
The root package stays `0.0.0` and `private`; this release provides no npm publish path.

## Five-minute source start

Install Node.js >=24.16.0 and pnpm >=12.18.0 first.
From a fresh clone, run:

```sh
git clone https://github.com/ZEDIUM-Off/zedflow.git
cd zedflow
bash scripts/install.sh
pnpm zf --help
P="$PWD/.artifacts/quickstart/project"
G="$PWD/.artifacts/quickstart/global"
mkdir -p "$P" "$G"
pnpm zf --cwd "$P" --global-dir "$G" machines
```

The empty project exposes exactly `agent`, `machine-create` and `machine-refine`.
`pnpm zf` runs `node packages/cli/bin/zf.ts`; run these commands from the clone root.
Bootstrap downloads dependencies; it initializes no reference submodules.

### Use a provider

Choose a provider and model explicitly; Zedflow selects **no default model**.
Configure credentials before requesting model work:

```sh
pnpm zf --global-dir "$G" auth login <provider>
pnpm zf --global-dir "$G" models
pnpm zf --cwd "$P" --global-dir "$G" run agent \
  --config '{"model":{"provider":"<provider>","id":"<model-id>"}}' \
  --prompt 'Explain this project' --wait --exit-when-idle
```

Replace angle-bracket placeholders with values from your provider catalog.
Provider calls can incur charges; the five-minute setup excludes authentication and model response time.
Install `rg` and `fd` before using the agent's search tools.

## Create → refine ticket-triage

`machine-create` drafts one machine, requests approval, verifies operator cases and publishes a new project machine.
`machine-refine` reproduces a defect, requests exact-diff approval and verifies a fix without applying it.

Keep the original cases independent of the model. Replace placeholders with your selected model and returned run IDs.
The [detailed operator guide](docs/domains/development/authoring-machines.md#ticket-triage-create--refine) explains each review checkpoint.

```sh
ZF="$PWD/packages/cli/bin/zf.ts"
CONFIG="{\"model\":{\"provider\":\"<provider>\",\"id\":\"<model-id>\"},\"zfEntry\":\"$ZF\"}"
CASES='[{"id":"ordinary","events":[{"type":"TRIAGE","priority":"ordinary","description":"Question"}],"expectedValue":"queued"},{"id":"critical","events":[{"type":"TRIAGE","priority":"critical","description":"Service down"}],"expectedValue":"in_review"}]'
pnpm zf --cwd "$P" --global-dir "$G" --output=json run machine-create \
  --config "$CONFIG" --wait --exit-when-idle \
  --event "{\"type\":\"CREATE\",\"id\":\"ticket-triage\",\"goal\":\"Route ordinary tickets to queued and critical tickets to in_review\",\"scenarios\":$CASES}"
CREATE_RUN_ID='<returned-create-id>'
pnpm zf --cwd "$P" --global-dir "$G" --output=json show "$CREATE_RUN_ID"
```

Review `view.context.proposal.source` before approving its exact `proposal.digest`:

```sh
pnpm zf --cwd "$P" --global-dir "$G" --output=json send "$CREATE_RUN_ID" --wait \
  --event '{"type":"APPROVE","digest":"<reviewed-proposal-digest>"}'
pnpm zf --cwd "$P" --global-dir "$G" --output=json run ticket-triage \
  --wait --exit-when-idle --event '{"type":"TRIAGE","priority":"critical"}'
```

Require publication success, then `view.value: in_review` for that missing-description ticket.
Copy the ticket run ID; grant it to refinement:

```sh
TRACE_RUN_ID='<returned-ticket-run-id>'
REGRESSION='{"id":"missing-description","events":[{"type":"TRIAGE","priority":"critical"}],"expectedValue":"needs_description"}'
pnpm zf --cwd "$P" --global-dir "$G" --output=json run machine-refine \
  --config "$CONFIG" --allow-trace "$TRACE_RUN_ID" --wait --exit-when-idle \
  --event "{\"type\":\"REFINE\",\"id\":\"ticket-triage\",\"goal\":\"Require a description before review\",\"traceRunId\":\"$TRACE_RUN_ID\",\"scenarios\":$CASES,\"regression\":$REGRESSION,\"observedValue\":\"in_review\"}"
REFINE_RUN_ID='<returned-refine-id>'
pnpm zf --cwd "$P" --global-dir "$G" --output=json show "$REFINE_RUN_ID"
```

Review `view.context.baseline.source` and `baseline.digest`; authorize replay of those original bytes:

```sh
pnpm zf --cwd "$P" --global-dir "$G" --output=json send "$REFINE_RUN_ID" --wait \
  --event '{"type":"APPROVE_REPLAY","digest":"<reviewed-baseline-digest>"}'
pnpm zf --cwd "$P" --global-dir "$G" --output=json show "$REFINE_RUN_ID"
```

Review `view.context.before`, `proposal.source`, `diff.patch` and `diff.digest` before approving the exact diff:

```sh
pnpm zf --cwd "$P" --global-dir "$G" --output=json send "$REFINE_RUN_ID" --wait \
  --event '{"type":"APPROVE","digest":"<reviewed-diff-digest>"}'
```

Require `output.status: verified`, preserved ordinary/critical cases and `in_review` → `needs_description` on identical regression input.
`output.applied` stays `false`; refinement never applies the fix.
Send `--event '{"type":"REFUSE"}'` instead of approval to refuse either review.
A real model can fail these cases; stop rather than approve a mismatched proposal.

**Approved machine TypeScript runs with host privileges. There is no sandbox.**
Read every proposal before approval; approval authorizes imports and their filesystem or network effects.

## Verify without credentials

After bootstrap, run the controlled-provider journey separately from the provider setup:

```sh
pnpm test tests/machines/workflows/authoring-journey.test.ts \
  tests/machines/workflows/machine-create.test.ts \
  tests/machines/workflows/machine-refine.test.ts
```

These tests use scripted replies and real CLI/runtime effects, without provider credentials or provider network calls.
They verify creation, the preserved original, `in_review` → `needs_description`, and refusal paths.
They do not prove that a real model produces a correct proposal.

## Pre-release limits

- The SQLite v2 store has no migration path. Use fresh isolated project/global directories for this journey.
- Publication has a non-atomic check-to-rename window; an empty competing directory can be replaced.
- Cancellation and timeout reap the foreground verifier group; disposable staging runs are retained without stop or resume.
- Host SIGKILL, escaped processes or denied OS kills can leave approved code running; verification is not process containment.
- Host SIGKILL can also leave hidden publication folders or uncertain publication results.
- Creation and refinement retain staging sessions; inspect them and clean up manually.
- A post-commit sync failure reports failure even when the machine is complete. Inspect before retrying.
- Source/manifest caps, bounded root-address evidence and proposal fingerprint exclusions constrain authoring.

Read [authoring limits and manual recovery](docs/domains/development/authoring-machines.md#authoring-limits-and-recovery) before real work.
Read the [CLI guide](docs/domains/development/cli-kit.md), [program guide](docs/domains/development/workspace-loop.md) and [Pi parity boundary](docs/domains/development/agent-loop-parity.md) for details.
