import type {
  Page,
  RunFilter,
  RunInfo,
  RunTarget,
  RunView,
  RunUpdate,
  ZedflowClient,
} from '@zf/client';
import { pageItems } from './validation.ts';

/** Descendants are inspectable, never implicitly granted control authority. */
export const scopeRun = (host: ZedflowClient, root: RunTarget): ZedflowClient => {
  const scope = new RunScope(host, root);
  return {
    projects: async () =>
      (await host.projects()).filter((project) => project.id === root.projectId),
    machines: async (target) => {
      scope.assertProject(target.projectId);
      const ids = new Set((await scope.all()).map((run) => run.machineId));
      return (await host.machines(target)).filter((machine) => ids.has(machine.id));
    },
    runs: (filter) => scope.runs(filter),
    read: async (target) => {
      await scope.assertRead(target);
      return scope.read(target);
    },
    subscribe: async (target, receive) => {
      await scope.assertRead(target);
      return host.subscribe(target, (update) => receive(scope.update(update)));
    },
    ...scopedQueries(host, scope),
    ...scopedControls(host, scope),
  };
};

class RunScope {
  readonly #host: ZedflowClient;
  readonly #root: RunTarget;

  public constructor(host: ZedflowClient, root: RunTarget) {
    this.#host = host;
    this.#root = root;
  }

  public assertProject(projectId: string): void {
    if (projectId !== this.#root.projectId) {
      throw new Error('Project is outside run scope');
    }
  }

  public assertControl(target: RunTarget): void {
    this.assertProject(target.projectId);
    if (target.runId !== this.#root.runId) {
      throw new Error('Only the root run may be controlled');
    }
  }

  public async assertRead(target: RunTarget): Promise<void> {
    this.assertProject(target.projectId);
    if (target.runId === this.#root.runId) {
      return;
    }
    if ((await this.all()).some((run) => run.runId === target.runId)) {
      return;
    }
    throw new Error('Run is outside root ancestry');
  }

  public async read(target: RunTarget): Promise<RunView> {
    return this.#view(await this.#host.read(target));
  }

  public update(update: RunUpdate): RunUpdate {
    return update.type === 'snapshot' ? { ...update, view: this.#view(update.view) } : update;
  }

  #view(view: RunView): RunView {
    return view.runId === this.#root.runId ? view : { ...view, interactive: false, events: [] };
  }

  public async all(): Promise<readonly RunInfo[]> {
    const entries = await listAll(this.#host, this.#root.projectId);
    if (!entries.some((entry) => entry.runId === this.#root.runId)) {
      throw new Error('Root run not found');
    }
    const included = new Set([this.#root.runId]);
    let size = 0;
    while (size !== included.size) {
      size = included.size;
      for (const entry of entries) {
        if (entry.parentRunId !== undefined && included.has(entry.parentRunId)) {
          included.add(entry.runId);
        }
      }
    }
    return entries
      .filter((entry) => included.has(entry.runId))
      .map((entry) =>
        entry.runId === this.#root.runId ? entry : { ...entry, interactive: false },
      );
  }

  public async runs(filter: RunFilter): Promise<Page<RunInfo>> {
    this.assertProject(filter.projectId);
    const entries = (await this.all()).filter(
      (run) =>
        (filter.machineId === undefined || run.machineId === filter.machineId) &&
        (filter.status === undefined || run.status === filter.status) &&
        (filter.parentRunId === undefined || run.parentRunId === filter.parentRunId),
    );
    return pageItems(entries, filter);
  }
}

const listAll = async (host: ZedflowClient, projectId: string): Promise<readonly RunInfo[]> => {
  const entries: RunInfo[] = [];
  const visited = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await host.runs({
      projectId,
      limit: 1000,
      ...(cursor === undefined ? {} : { cursor }),
    });
    entries.push(...page.items);
    cursor = page.nextCursor;
    if (cursor !== undefined && visited.has(cursor)) {
      throw new Error('Repeated catalog cursor');
    }
    if (cursor !== undefined) {
      visited.add(cursor);
    }
  } while (cursor !== undefined);
  return entries;
};

const scopedQueries = (host: ZedflowClient, scope: RunScope): Pick<ZedflowClient, 'query'> => {
  const query = host.query;
  return query === undefined
    ? {}
    : {
        query: async (request) => {
          await scope.assertRead(request);
          return query(request);
        },
      };
};

const scopedControls = (
  host: ZedflowClient,
  scope: RunScope,
): Pick<ZedflowClient, 'check' | 'send' | 'resume'> => {
  const { check, send } = host;
  return {
    ...(check === undefined
      ? {}
      : {
          check: async (request) => {
            scope.assertControl(request);
            return check(request);
          },
        }),
    ...(send === undefined
      ? {}
      : {
          send: async (request) => {
            scope.assertControl(request);
            return send(request);
          },
        }),
    ...scopedResume(host, scope),
  };
};

const scopedResume = (host: ZedflowClient, scope: RunScope): Pick<ZedflowClient, 'resume'> => {
  const resume = host.resume;
  return resume === undefined
    ? {}
    : {
        resume: async (request) => {
          scope.assertControl(request);
          return resume(request);
        },
      };
};
