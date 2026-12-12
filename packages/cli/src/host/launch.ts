import type { RunInfo } from '@zf/client';
import { DurableRunner, type DurableRunResult, type LiveRunConnection } from '@zf/durable';
import { createKitEffectPolicyResolver } from '@zf/kit';
import type { AnyActorLogic } from 'xstate';
import { buildMachineInput } from '../commands/run-options.ts';
import type { HostMachine } from './catalog.ts';
import { RunInspection } from './inspection.ts';
import type { ProjectHostOptions } from './options.ts';
import { deferred, type Deferred } from './deferred.ts';
import { toRunInfo, type RunViews } from './views.ts';

export interface Execution {
  readonly connection: Promise<LiveRunConnection<AnyActorLogic>>;
  readonly first: Promise<RunInfo>;
  readonly settled: Promise<void>;
}

export interface LaunchOptions {
  readonly machine: HostMachine;
  readonly runner: DurableRunner;
  readonly runId: string;
  readonly start: { readonly input: Readonly<Record<string, unknown>> } | undefined;
  readonly options: ProjectHostOptions;
  readonly enqueue?: (connection: LiveRunConnection<AnyActorLogic>) => void;
}

export const launchExecution = (
  config: LaunchOptions,
  active: Set<string>,
  views: RunViews,
): Execution => {
  const ready = deferred<LiveRunConnection<AnyActorLogic>>();
  const first = deferred<RunInfo>();
  const inspection = new RunInspection(
    views,
    config.runId,
    config.options.definitions?.[config.machine.entry.id],
    config.options.flags.structure,
  );
  const runner = executionRunner(config, inspection);
  const onLive = observeExecution(config, views, { ready, first });
  active.add(config.runId);
  const work = runExecution(config, runner, onLive);
  const settled = settleExecution(work, { ready, first }, () => {
    inspection.disconnect();
    active.delete(config.runId);
    views.release(config.runId);
  });
  return { connection: ready.promise, first: first.promise, settled };
};

const executionRunner = (config: LaunchOptions, inspection: RunInspection): DurableRunner =>
  new DurableRunner({
    backend: config.runner.backend,
    index: config.runner.index,
    inspectRun: inspection.inspectRun,
    resolveEffectPolicy: createKitEffectPolicyResolver(config.machine.env.tools),
    ...(config.machine.env.restartLimit === undefined
      ? {}
      : { restartLimit: config.machine.env.restartLimit }),
  });

interface ExecutionReady {
  readonly ready: Deferred<LiveRunConnection<AnyActorLogic>>;
  readonly first: Deferred<RunInfo>;
}

const observeExecution = (config: LaunchOptions, views: RunViews, deferred: ExecutionReady) => {
  const info = toRunInfo({
    ...views.current(config.runId),
    projectId: config.options.projectId,
    machineId: config.machine.entry.id,
    runId: config.runId,
    status: 'running',
    live: true,
    interactive:
      Object.keys(config.options.definitions?.[config.machine.entry.id]?.contract.events ?? {})
        .length > 0,
  });
  const epoch = globalThis.crypto.randomUUID();
  return (connection: LiveRunConnection<AnyActorLogic>): void => {
    connection.subscribe((value) => {
      try {
        views.live(info, epoch, value);
        if (value.snapshot !== undefined) {
          deferred.first.resolve(toRunInfo(views.current(config.runId) ?? info));
        }
      } catch (error) {
        deferred.first.reject(error);
      }
    });
    deferred.ready.resolve(connection);
    config.enqueue?.(connection);
  };
};

const runExecution = (
  config: LaunchOptions,
  runner: DurableRunner,
  onLive: (connection: LiveRunConnection<AnyActorLogic>) => void,
): Promise<DurableRunResult<AnyActorLogic>> => {
  const common = { onLive, waitForTimers: true };
  return config.start === undefined
    ? runner.resume(config.runId, config.machine.env.logic, common)
    : runner.start({
        ...common,
        runId: config.runId,
        logic: config.machine.env.logic,
        input: {
          ...buildMachineInput(config.machine.env, config.options.flags),
          ...config.start.input,
        },
      });
};

const settleExecution = (
  work: Promise<unknown>,
  deferred: ExecutionReady,
  release: () => void,
): Promise<void> =>
  work
    .then(
      () => undefined,
      (error: unknown) => {
        deferred.ready.reject(error);
        deferred.first.reject(error);
      },
    )
    .finally(release);
