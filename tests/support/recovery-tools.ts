import { defineTool, type ZedflowTool } from '@zf/tools';

interface Stats {
  unsafeCalls: number;
  safeCalls: number;
  memoCalls: number;
}
interface Fixtures {
  tools: ZedflowTool[];
  stats: Stats;
  unsafeAbort: AbortController;
  safeAbort: AbortController;
}
const deployment = (stats: Stats, unsafeAbort: AbortController): ZedflowTool =>
  defineTool({
    name: 'deploy_step',
    description: 'Unsafe side-effecting deploy step',
    replay: 'unsafe',
    run: async (_input: { env: string }, api): Promise<string> => {
      stats.unsafeCalls += 1;
      api.output('step 1 applied\n');
      setTimeout(() => unsafeAbort.abort(), 15);
      return new Promise<string>(() => undefined);
    },
  });
const tokenFetch = (stats: Stats, safeAbort: AbortController): ZedflowTool =>
  defineTool({
    name: 'fetch_token',
    description: 'Safe idempotent token fetch',
    replay: 'safe',
    run: async (
      _input: Record<string, unknown>,
      api,
    ): Promise<{ nonce: string; token: string }> => {
      stats.safeCalls += 1;
      const token = await api.memo('nonce', () => {
        stats.memoCalls += 1;
        return `tok-${String(stats.memoCalls)}`;
      });
      if (stats.safeCalls === 1) {
        setTimeout(() => safeAbort.abort(), 15);
        return new Promise<{ nonce: string; token: string }>(() => undefined);
      }
      return { nonce: token, token: 'secret-marker' };
    },
  });
export const createRecoveryTools = (): Fixtures => {
  const stats = { unsafeCalls: 0, safeCalls: 0, memoCalls: 0 };
  const unsafeAbort = new AbortController();
  const safeAbort = new AbortController();
  return {
    tools: [deployment(stats, unsafeAbort), tokenFetch(stats, safeAbort)],
    stats,
    unsafeAbort,
    safeAbort,
  };
};

export const createRecordTool = (): { record: ZedflowTool; stats: { committedCalls: number } } => {
  const stats = { committedCalls: 0 };
  const record = defineTool({
    name: 'record',
    description: 'Record once',
    replay: 'unsafe',
    run: (input: { value: number }): { recorded: number } => {
      stats.committedCalls += 1;
      return { recorded: input.value };
    },
    format: (output) => `Recorded ${String(output.recorded)}`,
  });
  return { record, stats };
};
