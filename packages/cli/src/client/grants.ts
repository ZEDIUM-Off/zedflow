import type { RunInfo, RunView, ZedflowClient } from '@zf/client';

export interface HostGrants {
  readonly allowStart?: boolean;
  readonly allowControl?: boolean;
}

const readOnly = <T extends RunInfo>(run: T): T => ({ ...run, interactive: false });
const readOnlyView = (view: RunView): RunView => ({ ...readOnly(view), events: [] });

/** Explicitly pick methods so a future control capability cannot cross this boundary by default. */
export const exposedHost = (host: ZedflowClient, grants: HostGrants): ZedflowClient => {
  const control = Boolean(grants.allowControl && host.send);
  return {
    projects: () => host.projects(),
    machines: (target) => host.machines(target),
    runs: async (request) => {
      const page = await host.runs(request);
      return control ? page : { ...page, items: page.items.map(readOnly) };
    },
    read: async (target) => {
      const view = await host.read(target);
      return control ? view : readOnlyView(view);
    },
    subscribe: (target, receive) =>
      host.subscribe(target, (update) => {
        receive(
          !control && update.type === 'snapshot'
            ? { type: 'snapshot', view: readOnlyView(update.view) }
            : update,
        );
      }),
    ...(host.query ? { query: host.query.bind(host) } : {}),
    ...(grants.allowControl && host.check ? { check: host.check.bind(host) } : {}),
    ...writeGrants(host, grants, control),
  };
};

const writeGrants = (
  host: ZedflowClient,
  grants: HostGrants,
  control: boolean,
): Partial<ZedflowClient> => {
  const start = grants.allowStart && host.start?.bind(host);
  return {
    ...(control && host.send ? { send: host.send.bind(host) } : {}),
    ...(grants.allowControl && host.resume ? { resume: host.resume.bind(host) } : {}),
    ...(start
      ? {
          start: async (request) => {
            const run = await start(request);
            return control ? run : readOnly(run);
          },
        }
      : {}),
  };
};
