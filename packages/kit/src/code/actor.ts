import { randomUUID } from 'node:crypto';
import { tagActorReplayPolicy, redactSensitive } from '@zf/config';
import { createAsyncLogic, type AsyncActorLogic } from 'xstate';
import type { ToolCallActorEvent } from '../actors/tool-call.ts';
import { assertJsonSerializable } from '../actors/types.ts';
import { CodeArchive, type CodeWorkspace } from './archive.ts';
import { runProgram, type Report } from './program.ts';
import { parseCommand, updateWorkspace } from './workspace.ts';
import type { CodeCallInput, CodeCallOptions, CodeCallResult, CodeContext } from './types.ts';

export type CodeActor = AsyncActorLogic<CodeCallResult, CodeCallInput, ToolCallActorEvent>;
const limitText = (text: string): string =>
  text.length > 32000 ? `${text.slice(0, 32000)}\n[truncated]` : text;
const failure = (error: unknown): Report => ({
  ok: false,
  text: String(redactSensitive(error instanceof Error ? error.message : String(error))),
});

const finish = (
  ctx: CodeContext,
  report: Report,
  started: number,
  workspace?: CodeWorkspace,
): CodeCallResult => {
  const {
    input: { name, toolCallId, revision: parent },
    options,
    usage,
  } = ctx;
  const text = limitText(report.text);
  const revision = workspace
    ? options.archive?.save(report.workspace ?? workspace, {
        ...(parent ? { parent } : {}),
        ok: report.ok,
        toolCallId,
        text,
        calls: report.calls ?? [],
      })
    : parent;
  const result: CodeCallResult = {
    name,
    toolCallId,
    ok: report.ok,
    outcome: report.ok ? 'completed' : 'failed',
    durationMs: Date.now() - started,
    ...(revision ? { revision } : {}),
    ...(usage.length ? { usage } : {}),
    ...(report.output !== undefined && report.text.length <= 32000
      ? { output: report.output }
      : {}),
    ...(report.ok ? { text } : { text: '', error: text }),
  };
  assertJsonSerializable(result, 'codeCall.result');
  return result;
};

const run = async (ctx: CodeContext): Promise<CodeCallResult> => {
  const started = Date.now();
  const { input, options } = ctx;
  let workspace: CodeWorkspace | undefined;
  try {
    assertJsonSerializable(input, 'codeCall.input');
    if (input.name !== 'codemode') {
      throw new Error('Only codemode is available. Discover capabilities with action: api.');
    }
    const command = parseCommand(input.arguments);
    workspace = updateWorkspace(
      input.revision ? options.archive?.read(input.revision) : undefined,
      command,
    );
    const report = await runProgram(ctx, workspace, command);
    return finish(ctx, report, started, workspace);
  } catch (error) {
    return finish(ctx, failure(error), started, workspace);
  }
};

export const createCodeCallActor = (config: CodeCallOptions = {}): CodeActor => {
  const options = { ...config, archive: config.archive ?? new CodeArchive() };
  return tagActorReplayPolicy(
    createAsyncLogic<CodeCallResult, CodeCallInput, ToolCallActorEvent>({
      id: 'codeCall',
      run: async ({ input, signal }, enq) => {
        const attempt = await enq.step('codeScope', () => randomUUID());
        return run({
          input,
          options,
          signal,
          usage: [],
          attempt,
          memo: (key, value) =>
            enq.step(key, () => (typeof value === 'function' ? (value as () => never)() : value)),
          output: (chunk) => {
            enq.emit({
              type: 'tool.output',
              name: input.name,
              toolCallId: input.toolCallId,
              chunk,
            });
          },
        });
      },
    }),
    'safe',
  );
};
