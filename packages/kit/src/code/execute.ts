import {
  runCode,
  SafeExecutionError,
  type CodemodeResult,
  type CodeExecutionOptions,
} from '@zf/tools';
import { dispatch, observe, reserve } from './dispatch.ts';
import type { Environment } from './environment.ts';
import { runtimeSource } from './runtime.ts';
import { commitWrites, vmStore } from './storage.ts';
import { testReport } from './suite.ts';
import type { CodeContext } from './types.ts';
import type { Project } from './workspace.ts';
import type { Report } from './program.ts';
const render = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
const report = (result: CodemodeResult, project: Project, tests?: readonly string[]): Report => {
  const lines = result.output.map((item) =>
    item.type === 'text' ? item.text : `Image: ${item.mimeType}`,
  );
  if (!result.ok) {
    return {
      ok: false,
      status: result.error.kind === 'script' ? 'failed' : 'interrupted',
      text: [result.error.message, ...lines].join('\n'),
    };
  }
  if (tests) {
    return testReport(project, result, tests);
  }
  return commit(project, result, lines);
};
const publish = (
  project: Project,
  writes: Extract<CodemodeResult, { ok: true }>['storeWrites'],
): Project => {
  if (!Object.keys(writes.set).length && !writes.delete.length) {
    return project;
  }
  // Tests may depend on load(). A later write invalidates the displayed summary, not its archived report.
  const state = { ...project.state };
  delete state.tests;
  return commitWrites({ ...project, state }, writes);
};
const commit = (
  project: Project,
  result: Extract<CodemodeResult, { ok: true }>,
  lines: string[],
): Report => {
  try {
    const workspace = publish(project, result.storeWrites);
    const text = [...lines, render(result.value)].join('\n').trimEnd();
    return {
      ok: true,
      text,
      status: 'completed',
      workspace,
      ...(result.value === undefined ? {} : { output: result.value }),
    };
  } catch (error) {
    return {
      ok: false,
      status: 'failed',
      text: `${String(error)}. Changes discarded; host effects may already have run.`,
    };
  }
};
const isolated =
  (execute: CodeExecutionOptions['execute']): CodeExecutionOptions['execute'] =>
  async (call, signal) => {
    if (call.target === 'global' && call.name === '__clock') {
      return execute(call, signal);
    }
    throw new SafeExecutionError('Test suites cannot call live capabilities. Inject a fake.');
  };
const execute = async (
  ctx: CodeContext,
  env: Environment,
  project: Project,
  code: string,
): Promise<CodemodeResult> => {
  const { options, signal, memo } = ctx;
  const testing = ctx.action === 'test';
  return runCode(runtimeSource() + code, {
    tools: env.tools,
    globals: env.globals,
    signal,
    memo,
    store: vmStore(project),
    timeoutMs: options.timeoutMs ?? 60_000,
    memoryLimitBytes: options.memoryLimitBytes ?? 64 * 1024 * 1024,
    maxCalls: options.maxCalls ?? 100,
    policy: env.policy,
    execute: testing ? isolated(dispatch(ctx, env)) : dispatch(ctx, env),
    ...(testing ? {} : { onIssue: reserve(ctx), onDelivery: observe(ctx) }),
    concurrent: (name) => name.startsWith('__kit_'),
  });
};
export const runCompiled = async (
  ctx: CodeContext,
  project: Project,
  env: Environment,
  program: { code: string; tests?: string[] },
): Promise<Report> =>
  report(await execute(ctx, env, project, program.code), project, program.tests);
