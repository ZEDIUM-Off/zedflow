import { randomUUID } from 'node:crypto';
import { tagActorReplayPolicy, redactSensitive } from '@zf/config';
import { createAsyncLogic, type AsyncActorLogic } from 'xstate';
import type { ToolCallActorEvent } from '../actors/tool-call.ts';
import { assertJsonSerializable } from '../actors/types.ts';
import { archivedOutput, archiveFor, type CodeWorkspace } from './archive.ts';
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

const save = (ctx: CodeContext, report: Report, workspace?: CodeWorkspace): string | undefined => {
  const {
    input: { toolCallId, revision: parent },
    options,
  } = ctx;
  const text = limitText(report.text);
  return workspace
    ? options.archive?.save(report.workspace ?? workspace, {
        ...(parent ? { parent } : {}),
        ok: report.ok,
        toolCallId,
        text,
        ...archivedOutput(report.output),
        calls: ctx.calls,
      })
    : parent;
};
const finish = (
  ctx: CodeContext,
  report: Report,
  started: number,
  workspace?: CodeWorkspace,
): CodeCallResult => {
  const {
    input: { name, toolCallId },
    usage,
  } = ctx;
  const text = limitText(report.text);
  const revision = save(ctx, report, workspace);
  const result: CodeCallResult = {
    name,
    toolCallId,
    ok: report.ok,
    outcome: report.ok ? 'completed' : 'failed',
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

class UnreadableRevision extends Error {}

const restoreWorkspace = (
  { input, options }: CodeContext,
  reset = false,
): CodeWorkspace | undefined => {
  if (!input.revision || reset) {
    return;
  }
  try {
    return options.archive?.read(input.revision);
  } catch {
    throw new UnreadableRevision(
      'Missing or corrupt code revision. Use reset: true to start a new workspace.',
    );
  }
};

const run = async (ctx: CodeContext): Promise<CodeCallResult> => {
  const started = Date.now();
  const { input, options } = ctx;
  try {
    assertJsonSerializable(input, 'codeCall.input');
    if (input.name !== 'codemode') {
      throw new Error('Only codemode is available. Discover capabilities with action: api.');
    }
    const command = parseCommand(input.arguments, options.skills);
    const workspace = updateWorkspace(restoreWorkspace(ctx, command.reset), command);
    const report = await runProgram(ctx, workspace, command).catch(failure);
    return finish(ctx, report, started, workspace);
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
    createAsyncLogic<CodeCallResult, CodeCallInput, ToolCallActorEvent>({
      id: 'codeCall',
      run: async ({ input, signal, system }, enq) => {
        const attempt = await enq.step('codeScope', () => randomUUID());
        const result = await run({
          input,
          options: { ...config, archive: config.archive ?? archiveFor(system) },
          signal,
          usage: new Map(),
          calls: [],
          attempt,
          memo: <T>(key: string, value: T | (() => T | Promise<T>)) =>
            enq.step(key, () =>
              typeof value === 'function' ? (value as () => T | Promise<T>)() : value,
            ),
          output: (chunk) => enq.emit(outputEvent(input, chunk)),
        });
        signal.throwIfAborted();
        return result;
      },
    }),
    'safe',
  );
};
