---
name: zf-graph-of-thoughts
description: Run a bounded multi-model Graph of Thoughts recipe with XState v6, public candidate artifacts, aggregation, and deterministic verification.
---

# Graph of Thoughts

Use this workflow when independent candidates and recombination improve a checkable result.
A graph node stores a public artifact, model identity, score, and parent identifiers.
Edges describe dependencies between artifacts, not hidden reasoning.

Read [the sorting recipe](recipes/sort-graph.ts) for an executable example inspired by SPCL's Graph of Thoughts sorting task.
The recipe generates three candidates, scores them, aggregates two parents, refines once, and verifies the final result.
Verification checks both ascending order and preservation of the input multiset.
A failed verification returns `verified: false`; it never becomes a claimed success.

## General problems

Read [the evidence recipe](recipes/evidence-graph.ts) for source-grounded questions beyond sorting.
Copy [the artifact helpers](recipes/evidence-artifacts.ts) beside the evidence recipe in your codeCall module files.
Call `runEvidenceGraph({task, sources, models, verify})` from your entry module.
Provide `sources` as source identifiers mapped to trusted text.
Provide `verify` as an executable acceptance check returning `{ok: boolean, checks: string[]}`.
The machine generates three candidates, scores exact citations, aggregates two candidates, refines once, and invokes your verifier.
Citation checks establish grounding, not semantic entailment or answer correctness.
Return `verified: true` only when your acceptance verifier succeeds.
A rubric requiring human judgment needs a human acceptance check before treating the answer as correct.

Example verifier for a supplied release-date source:

```ts
verify: (artifact) => ({
  ok: artifact.answer.includes('2026-03-01'),
  checks: ['Answer contains the source release date 2026-03-01'],
});
```

Adapt the check to the actual task; a substring check cannot verify a general conclusion.
Both recipes use five model calls without retries.

## Run the sorting machine

Choose authenticated model references for `generate`, `aggregate`, and `refine` before execution.
Use distinct references when you need multiple models.
Read the recipe through `await skills.read('zf-graph-of-thoughts', 'recipes/sort-graph.ts')`.
Attach the recipe to the same `codemode` request as your `files` object.
Use `resources: [{skill: "zf-graph-of-thoughts", path: "recipes/sort-graph.ts", file: "machines/sort-graph.ts"}]`.
This copies the configured source without repeating its contents in the request.
Provide `main.ts` as the entry module:

```ts
import { runGraph } from '../machines/sort-graph.ts';

export async function main() {
  return runGraph({
    values: [9, 2, 9, -1, 4],
    models: {
      generate: 'openai/gpt-4.1-mini',
      aggregate: 'anthropic/claude-sonnet-4-5',
      refine: 'openai/gpt-4.1',
    },
  });
}
```

The run makes five model calls with bounded tokens and no retries.
Stop after one graph run; inspect verification failures before authorizing another run.
Provider billing and the host's execution timeout still apply.

## Adapt

Replace the sorting scorer and verifier together for another task.
Use executable tests, source-grounded citations, or explicit acceptance checks as the verifier.
A model's confidence alone does not establish correctness.
Return evidence, dependency edges, and verification results rather than private chain-of-thought.

Sources: [SPCL Graph of Thoughts](https://github.com/spcl/graph-of-thoughts) and [Stately agent skills](https://github.com/statelyai/skills/tree/main/plugins/stately-agent/skills).
