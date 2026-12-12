import { randomUUID } from 'node:crypto';
import { tagActorReplayPolicy } from '@zf/config';
import { createAsyncLogic, type AsyncActorLogic } from 'xstate';
import type { ToolCallActorEvent } from '../actors/tool-call.ts';
import { assertJsonSerializable } from '../actors/types.ts';
import { archiveFor } from './archive.ts';
import type { Report } from './program.ts';
import { failure, limitText, runSession, UnreadableRevision } from './session.ts';
import type {
  CodeCallInput,
  CodeCallOptions,
  CodeCallResult,
  CodeContext,
  CodeProgress,
} from './types.ts';

export type CodeActor = AsyncActorLogic<
  CodeCallResult,
  CodeCallInput,
  ToolCallActorEvent | CodeProgress
>;
type Session = Omit<CodeContext, 'action'>;
const outcome = (report: Report): CodeCallResult['outcome'] =>
  report.ok ? 'completed' : report.status === 'interrupted' ? 'interrupted' : 'failed';
const finish = (
  ctx: Session,
  report: Report & { revision?: string },
  started: number,
): CodeCallResult => {
  const {
    input: { name, toolCallId },
    usage,
  } = ctx;
  const text = limitText(report.text);
  const revision = report.revision ?? ctx.input.revision;
  const result: CodeCallResult = {
    name,
    toolCallId,
    ok: report.ok,
    outcome: outcome(report),
    durationMs: Date.now() - started,
    ...(revision ? { revision } : {}),
    ...(usage.size ? { usage: [...usage.values()] } : {}),
    ...(report.output !== undefined && report.text.length <= 32000
      ? { output: report.output }
      : {}),
    ...(report.ok ? { text } : { text: '', error: text }),
  };
  assertJsonSerializable(result, 'codeCall.result');
  return result;
};

const run = async (ctx: Session): Promise<CodeCallResult> => {
  const started = Date.now();
  try {
    assertJsonSerializable(ctx.input, 'codeCall.input');
    if (ctx.input.name !== 'codemode') {
      throw new Error('Only codemode is available. Discover capabilities with action: api.');
    }
    return finish(ctx, await runSession(ctx), started);
  } catch (error) {
    const failed = finish(ctx, failure(error), started);
    return error instanceof UnreadableRevision ? { ...failed, revision: null } : failed;
  }
};

const outputEvent = ({ name, toolCallId }: CodeCallInput, chunk: string): ToolCallActorEvent => ({
  type: 'tool.output',
  name,
  toolCallId,
  chunk,
});

export const createCodeCallActor = (config: CodeCallOptions = {}): CodeActor => {
  return tagActorReplayPolicy(
    createAsyncLogic<CodeCallResult, CodeCallInput, ToolCallActorEvent | CodeProgress>({
      id: 'codeCall',
      run: async ({ input, signal, system }, enq) => {
        const attempt = await enq.step('codeScope', () => randomUUID());
        const result = await run({
          input,
          options: config,
          archive: config.archive ?? archiveFor(system),
          signal,
          usage: new Map(),
          calls: [],
          attempt,
          memo: <T>(key: string, value: T | (() => T | Promise<T>)) =>
            enq.step(key, () =>
              typeof value === 'function' ? (value as () => T | Promise<T>)() : value,
            ),
          progress: (phase, entry) =>
            enq.emit({ type: 'code.progress', phase, entry, toolCallId: input.toolCallId }),
          output: (chunk) => enq.emit(outputEvent(input, chunk)),
        });
        signal.throwIfAborted();
        return result;
      },
    }),
    'safe',
  );
};
