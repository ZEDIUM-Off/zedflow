import type { ModelCallInput, ModelCallResult } from '@zf/kit';

export interface Artifact {
  readonly answer: string;
  readonly evidence: readonly { readonly source: string; readonly quote: string }[];
}
export interface Verification {
  readonly ok: boolean;
  readonly checks: readonly string[];
}
export interface EvidenceInput {
  readonly task: string;
  readonly sources: Readonly<Record<string, string>>;
  readonly models: {
    readonly generate: string;
    readonly aggregate: string;
    readonly refine: string;
  };
  readonly verify: (artifact: Artifact) => Verification | Promise<Verification>;
}
export interface Node {
  readonly id: string;
  readonly parents: readonly string[];
  readonly modelRef: string;
  readonly artifact: Artifact | null;
  readonly score: number;
}
export interface Context {
  readonly nodes: readonly Node[];
  readonly verification: Verification;
}
export interface EvidenceResult extends Context {
  readonly verified: boolean;
}
export type Caller = (input: ModelCallInput) => Promise<ModelCallResult>;

const isEvidence = (items: unknown): items is Artifact['evidence'] =>
  Array.isArray(items) &&
  items.length > 0 &&
  items.length <= 8 &&
  items.every(
    (item: unknown) =>
      !!item &&
      typeof item === 'object' &&
      'source' in item &&
      typeof item.source === 'string' &&
      'quote' in item &&
      typeof item.quote === 'string' &&
      item.quote.length > 0,
  );

const asArtifact = (value: unknown): Artifact | null => {
  if (Object(value) !== value) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const answer = record['answer'];
  if (typeof answer !== 'string' || answer.length === 0 || answer.length > 8000) {
    return null;
  }
  const evidence = record['evidence'];
  return isEvidence(evidence) ? { answer, evidence } : null;
};

const parseArtifact = (text: string): Artifact | null => {
  try {
    return asArtifact(JSON.parse(text));
  } catch {
    return null;
  }
};

const score = (artifact: Artifact | null, sources: EvidenceInput['sources']): number => {
  if (
    !artifact ||
    artifact.evidence.some(
      (item) => !Object.hasOwn(sources, item.source) || !sources[item.source]?.includes(item.quote),
    )
  ) {
    return -1;
  }
  return new Set(artifact.evidence.map((item) => item.source)).size;
};

const requestFor = (
  input: EvidenceInput,
  stage: string,
  parents: readonly Node[],
): ModelCallInput['request'] => ({
  systemPrompt:
    'Return ONLY JSON {"answer":string,"evidence":[{"source":string,"quote":string}]}. Cite exact source quotes. Give no private reasoning. Generate an independent answer, aggregate complementary parent evidence, or refine the parent answer according to stage.',
  messages: [
    {
      role: 'user',
      content: JSON.stringify({ task: input.task, sources: input.sources, stage, parents }),
      timestamp: Date.now(),
    },
  ],
  tools: [],
  provenance: [],
});

export const produce = async (
  call: Caller,
  input: EvidenceInput,
  spec: { id: string; modelRef: string; parents: readonly Node[] },
): Promise<Node> => {
  const result = await call({
    modelRef: spec.modelRef,
    request: requestFor(input, spec.id, spec.parents),
    maxTokens: 2048,
    toolChoice: 'none',
  });
  if (result.errorMessage || result.stopReason !== 'stop') {
    throw new Error(`Model step ${spec.id} failed: ${result.errorMessage ?? result.stopReason}`);
  }
  const artifact = parseArtifact(result.text);
  return {
    id: spec.id,
    parents: spec.parents.map((node) => node.id),
    modelRef: result.modelRef,
    artifact,
    score: score(artifact, input.sources),
  };
};

export const verifyFinal = async (
  input: EvidenceInput,
  nodes: readonly Node[],
): Promise<Verification> => {
  const final = nodes.at(-1);
  if (!final?.artifact || score(final.artifact, input.sources) < 0) {
    return { ok: false, checks: ['Final artifact lacks valid exact source citations'] };
  }
  const result = await input.verify(final.artifact);
  if (
    typeof result.ok !== 'boolean' ||
    result.checks.length === 0 ||
    result.checks.length > 32 ||
    result.checks.some(
      (check) => typeof check !== 'string' || check.length === 0 || check.length > 1000,
    )
  ) {
    throw new Error('Verifier must return a boolean and 1-32 bounded check descriptions');
  }
  return result;
};

export const validate = (input: EvidenceInput): void => {
  if (
    !input.task.trim() ||
    input.task.length > 8000 ||
    Object.keys(input.sources).length === 0 ||
    Object.keys(input.sources).length > 32 ||
    JSON.stringify(input.sources).length > 32000
  ) {
    throw new Error('Provide a bounded task and 1-32 sources totaling at most 32000 characters');
  }
  if (Object.values(input.models).some((ref) => ref.trim().length === 0)) {
    throw new Error('Choose a model reference for every step');
  }
};
