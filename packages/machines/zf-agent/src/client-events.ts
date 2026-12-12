import { z } from 'zod';

const modelDelta = z.object({
  type: z.literal('model.delta'),
  delta: z.object({ type: z.literal('text_delta'), delta: z.string() }),
});
const codeProgress = z.object({
  type: z.literal('code.progress'),
  phase: z.enum(['checking', 'running']),
  entry: z.string(),
});
export type AgentClientEmission =
  | { readonly type: 'model.delta'; readonly text: string }
  | {
      readonly type: 'code.progress';
      readonly phase: 'checking' | 'running';
      readonly entry: string;
    };

/** Child notifications are transient; never infer a transcript or forward raw tool/provider data. */
export const projectAgentEmission = (event: unknown): AgentClientEmission | undefined => {
  const delta = modelDelta.safeParse(event);
  if (delta.success) {
    return { type: 'model.delta', text: delta.data.delta.delta };
  }
  const progress = codeProgress.safeParse(event);
  return progress.success ? progress.data : undefined;
};
