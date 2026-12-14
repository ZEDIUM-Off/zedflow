# Zedflow

![The harness is a program. A check can end in either verified or rejected.](docs/public/zedflow-banner.svg)

**Build agent harnesses as TypeScript state machines.** Decide when a model gets a turn, what it can use, and what counts as success. Inspect and resume each run on your own host.

[Install](#install) · [Quickstart](#quickstart) · [Philosophy](docs/domains/product/philosophy.md) · [Handbook](docs/index.md) · [Contributing](#contributing) · [Apache-2.0](#license)

## Install

On macOS (Apple silicon or Intel) or Linux (ARM64 or x64), use Node.js 24.16+, curl and tar. No Git checkout, global pnpm or sudo required.

```sh
curl -fsSL https://github.com/ZEDIUM-Off/zedflow/releases/latest/download/install.sh | sh
```

The installer downloads a private pnpm, verifies the release files and activates Zedflow. It adds `~/.local/bin` to your Bash or Zsh profile if needed.
Open a new terminal and run `zf docs`, or try `~/.local/bin/zf --version` immediately.

Already using Zedflow? Run `zf update` for a managed installation. For an [older launcher](docs/domains/development/installation.md#bootstrap-once), run the installer above. It backs up recognized `~/.local/bin/zf` launchers before switching, without deleting your checkout or runs.

[Inspect the installer](https://github.com/ZEDIUM-Off/zedflow/releases/latest/download/install.sh) · [Manage versions and updates](docs/domains/development/installation.md)

## Why Zedflow?

An agent proposes a patch. The tests fail. Should it try again, ask for help, or stop?
With Zedflow, you can put that decision in a transition, test it without a model, and inspect it after the run.

- **Compose the loop.** Use [XState](https://github.com/statelyai/xstate) for control flow. Invoke a single model call or an entire [agent](docs/domains/development/kit-methodology.md#composable-agent) inside a larger machine.
- **Give the agent a workspace.** The built-in agent uses one tool, `codemode`, to write and check TypeScript against the [capabilities you grant](docs/domains/agents/capabilities.md).
- **Keep the method.** Inspect [program revisions](docs/domains/agents/workspace.md) and turn an approved solution into a [reusable machine](docs/domains/agents/capitalization.md).
- **Choose the interface.** Follow a run from the [terminal](docs/domains/clients/terminal.md) or build a [client](docs/domains/clients/authoring.md) that exposes only the state and events you need.

## Quickstart

Try the bundled example in an empty directory. Machine files and configuration run as local code.

```sh
cp "$(zf docs path)/../examples/verify-sort.ts" .
zf run ./verify-sort.ts
```

<details>
<summary>Run from source instead (requires Git, Bash and pnpm 12.18+)</summary>

```sh
git clone https://github.com/ZEDIUM-Off/zedflow.git
cd zedflow
bash scripts/install.sh
pnpm zf run ./examples/verify-sort.ts
```

</details>

[The example](examples/verify-sort.ts) uses a fixed program in place of a model suggestion. It runs real TypeScript through `codeCall` without a provider or API key.

```text
status: done (durable)
state: "verified"
```

Now replace `.sort((a, b) => a - b)` with `.sort()` in the example. Run it again:

```sh
zf run ./verify-sort.ts
zf runs list
```

JavaScript sorts the numbers as strings by default. The program returns `[10, 2, 2]` instead of `[2, 2, 10]`.
The second run still finishes with `status: done`, but its final state is `"rejected"`.
**Finishing a run and passing a check are different decisions.**

## Build your own harness

For a code review, give the built-in agent read-only project tools and a turn limit:

```ts
import { agentMachine } from '@zf/machines/agent';
import { createReadOnlyTools } from '@zf/tools';

const reviewer = agentMachine.configure({
  tools: createReadOnlyTools(process.cwd()),
  maxTurns: 4,
  autoStop: true,
});
```

[Invoke `reviewer` as a child](docs/domains/development/xstate-v6-guide.md) with a prompt.
The parent machine decides whether to accept the review, request a second opinion or stop.
A live model needs a configured provider. Only grant access to files you can share with that provider.

| If you want to… | Start here |
| --- | --- |
| Give an agent tools and SDKs | [Programmable agents](docs/domains/development/code-call.md) |
| Compare candidate answers using an independent check | [Graph of Thoughts](docs/domains/agents/graph-of-thoughts.md) |
| Test a workflow with scripted model responses | [Machine fakes](docs/domains/development/qa-and-testing.md#machine-fakes) |
| Connect two terminals to the same run | [Counter](docs/domains/clients/authoring.md) → [Host and clients](docs/domains/clients/operations.md) |

Run `zf docs --open` for the searchable site or `zf docs` for the local handbook.
[Agents can read the same pages](docs/domains/development/handbook.md) through the installed skills.

## Contributing

Start with a small machine that reproduces the behavior. Include the expected transition and the one you observed.
Remove credentials and private data before sharing code or traces. Run `pnpm check` before proposing a change.
Unless you explicitly state otherwise, you submit contributions under the [Apache License 2.0](LICENSE).
See the [responsibility test](docs/domains/product/intent.md#responsibility-test) and [testing guide](docs/domains/development/qa-and-testing.md).

Zedflow builds on [Pi](https://pi.dev/) for model access and terminal components, and on XState v6 for machines and actors.

## License

Zedflow is open source under the [Apache License 2.0](LICENSE). You can use it commercially, modify it and redistribute it under the license terms.

The license covers Zedflow’s original code, documentation, examples and skills. Third-party components retain their own licenses. See [NOTICE](NOTICE).
For older revisions, check the license shipped with that revision.
