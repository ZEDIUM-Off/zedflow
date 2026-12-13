---
description: Read when you choose the initial model, restrict an agent or change a running selection.
---

# Choose a model

| Object | Responsibility |
| --- | --- |
| `ModelRegistry` | The host registers providers and resolves their model identities. |
| `ModelCatalog` | The host offers a restricted selection with credential-free metadata. |
| `defaultModel` | The [machine](../product/terms/machine/TERM.md) uses this fallback when nobody selects a model. |
| `model` | The operator selects an initial model explicitly. |
| `modelSelection` | The machine permits or rejects subsequent changes to the primary model. |

Use the canonical import for the agent.
Keep the catalog on the host.

```ts [host]
import { RegistryModelCatalog, type ModelRegistry } from '@zf/ai';
import { agentMachine } from '@zf/machines/agent';

export const reviewer = (registry: ModelRegistry) =>
  agentMachine.configure({
    catalog: new RegistryModelCatalog(registry, {
      providers: ['local'],
      models: ['local/reader', 'local/verifier'],
    }),
    defaultModel: 'local/reader',
    modelSelection: 'selectable',
  });
```

Register the example identities before starting a [run](../product/terms/run/TERM.md).
Replace the catalog with another `ModelCatalog` implementation to control discovery and resolution.
Keep endpoints, headers and credentials out of its results.

## Configure a project

Set `modelCatalog` in the global or project `zedflow.config.ts`.
Use `machineConfigs.agent.modelCatalog` to narrow the selection for the built-in agent.
Allowlist providers with `providers` or complete `provider/model` identities with `models`.
Omit an allowlist to leave that dimension unrestricted.
An empty allowlist permits nothing.
Each additional allowlist intersects the existing selection.
The `disabled` lists accumulate.

Select `model` in the definition or input, or pass `--model provider/id` to the CLI.
An explicit choice takes precedence over `defaultModel`.
The agent accepts `SET_MODEL` for later invocations by default.
An in-flight [model request](../product/terms/model-request/TERM.md) keeps its original selection.
Set `modelSelection: 'fixed'` to keep the initial choice throughout the run.
A lower layer cannot relax a fixed selection.

The project host limits `models` queries and `SET_MODEL` to chat models from authenticated providers.
Keyless custom providers with `authHeader: false` also appear.
The host intersects authenticated models with the composed `ModelCatalog`, run policies and fixed restrictions.
An explicit machine `ModelCatalog` intersects with the host catalog and still requires host authentication.
The host reads updated `auth.json` entries live and keeps endpoints, headers and credentials private.
In a local `zf tui` session, run `/login` or `/login openai` to authenticate an OAuth provider in place.

## Handle rejection

An unknown, disabled or unauthenticated choice rejects `SET_MODEL` and preserves the current selection.
The host returns a public rejection without disclosing credential state or paths.
An unbound agent cannot check whether a provider registers a model.
A checkpoint preserves the selected identity and run restrictions, not a live catalog.
If the host removes the selected model, choose an allowed replacement before retrying a selectable agent.

Nested [CodeCall capabilities](capabilities.md) can use other permitted models even when the primary selection is fixed.
The host checks model, classification and image calls against the applicable catalogs before dispatch.

## Gotchas

A removed provider entry once prevented a new agent from reaching its idle state.
Use `zf models list` to inspect all registered models, including unauthenticated providers.
Use `zf auth status` to verify which providers are authenticated on the host.
The host does not silently replace a saved selection.
