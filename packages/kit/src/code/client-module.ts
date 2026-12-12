import type { RunTarget, RunInfo, ZedflowClient } from '@zf/client';
import { sdkOperation } from '@zf/tools';
import { z } from 'zod';
import { waitForRun } from './wait-for-run.ts';

const runId = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
  .max(256);
const status = z.enum(['running', 'waiting', 'done', 'error', 'stopped']);
const info = z.object({
  runId,
  machineId: z.string(),
  status,
  live: z.boolean(),
  interactive: z.boolean(),
});
const view = info.extend({
  version: z.number(),
  state: z.unknown(),
  data: z.record(z.string(), z.unknown()),
  events: z.array(z.string()).readonly(),
});
const wait = z.strictObject({ runId, status, timeoutMs: z.number().int().positive().max(30_000) });
const request = z.strictObject({
  runId,
  requestId: z.string().min(1).max(256),
  event: z.object({ type: z.string().min(1) }).catchall(z.unknown()),
});
const sendResult = z.object({
  status: z.enum(['applied', 'rejected', 'duplicate', 'full', 'ended', 'cancelled', 'failed']),
  persisted: z.boolean(),
});

export interface ProjectModuleOptions {
  readonly projectId: string;
  /** Limit observations to these identities. The underlying host must already enforce project scope. */
  readonly runIds: 'project' | readonly string[];
  /** Explicit run and event allowlist. Omit for read-only access. */
  readonly commands?: Readonly<Record<string, readonly string[]>>;
}

const scopeFor = ({ projectId, runIds }: ProjectModuleOptions): Scope => {
  const grants = runIds === 'project' ? undefined : new Set(runIds);
  const target = (runId: string): RunTarget => {
    if (grants && !grants.has(runId)) {
      throw new Error('Run not granted');
    }
    return { projectId, runId };
  };
  const visible = (item: RunInfo): boolean =>
    item.projectId === projectId && (!grants || grants.has(item.runId));
  return { target, visible, projectId };
};
interface Scope {
  readonly projectId: string;
  readonly target: (runId: string) => RunTarget;
  readonly visible: (item: RunInfo) => boolean;
}

const listOperation = (client: ZedflowClient, scope: Scope): object =>
  sdkOperation({
    input: z.strictObject({
      limit: z.number().int().min(1).max(100),
      cursor: z.string().optional(),
      machineId: z.string().optional(),
    }),
    output: z.object({ items: z.array(info).readonly(), nextCursor: z.string().optional() }),
    description: 'List a page of granted runs. Follow nextCursor even for an empty page.',
    execute: async ({ limit, cursor, machineId }) => {
      const page = await client.runs({
        projectId: scope.projectId,
        limit,
        ...(cursor ? { cursor } : {}),
        ...(machineId ? { machineId } : {}),
      });
      return { ...page, items: page.items.filter(scope.visible).slice(0, limit) };
    },
  });

const writeOperations = (
  client: ZedflowClient,
  scope: Scope,
  options: ProjectModuleOptions,
): object => {
  const commands = new Map(
    Object.entries(options.commands ?? {}).map(([id, types]) => [id, new Set(types)]),
  );
  const send = client.send?.bind(client);
  if (!commands.size || !send) {
    return {};
  }
  return {
    send: sdkOperation({
      input: request,
      output: sendResult,
      description:
        'Send one permitted event using a stable requestId; inspect status and persisted separately.',
      execute: async ({ runId, event, requestId }) => {
        if (!commands.get(runId)?.has(event.type)) {
          throw new Error('Event not granted');
        }
        return send({ ...scope.target(runId), event, requestId });
      },
    }),
  };
};

const changesRequest = z.strictObject({
  runId,
  after: z.string().optional(),
  limit: z.number().int().min(1).max(100),
});
const changesPage = z.object({
  items: z.array(z.unknown()).readonly(),
  nextCursor: z.string().optional(),
});
const changeOperations = (client: ZedflowClient, scope: Scope): object => {
  const query = client.query?.bind(client);
  if (!query) {
    return {};
  }
  return {
    changes: sdkOperation({
      input: changesRequest,
      output: changesPage,
      description: 'Read one page from the optional public changes query, not the technical trace.',
      execute: async ({ runId, after, limit }) => {
        const page = await query({
          ...scope.target(runId),
          name: 'changes',
          limit,
          ...(after ? { cursor: after } : {}),
        });
        if (page.items.length > limit) {
          throw new Error('Oversized changes page');
        }
        return page;
      },
    }),
  };
};

/** Bind a trusted, already scoped host. No handles, callbacks or general control plane enter the VM. */
export const createProjectModule = (
  client: ZedflowClient,
  options: ProjectModuleOptions,
): object => {
  const scope = scopeFor(options);
  return {
    runs: {
      list: listOperation(client, scope),
      read: sdkOperation({
        input: z.strictObject({ runId }),
        output: view,
        description: 'Read the current public projection of one run.',
        execute: async ({ runId }) => client.read(scope.target(runId)),
      }),
      waitFor: sdkOperation({
        input: wait,
        output: view,
        description:
          'Wait at most 30 seconds for an observed run status. A gap requires resynchronization.',
        execute: async (input, signal) =>
          waitForRun(client, scope.target(input.runId), input, signal),
      }),
      ...changeOperations(client, scope),
      ...writeOperations(client, scope, options),
    },
  };
};
