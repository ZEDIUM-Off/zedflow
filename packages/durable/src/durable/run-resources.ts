import { appendFile, mkdir } from 'node:fs/promises';
import type { CheckpointBackend, RequestAdmissionResult } from '../backends/contract.ts';
import { RunLayout } from '../backends/layout.ts';
import { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import { RunIndex } from '../trace/run-index.ts';

export const resolveBackendLayout = (
  backend: CheckpointBackend,
  explicit?: RunLayout,
): RunLayout | undefined => {
  if (explicit !== undefined) {
    return explicit;
  }
  return backend.kind === 'fs' && 'layout' in backend && backend.layout instanceof RunLayout
    ? backend.layout
    : undefined;
};

export const createDefaultIndex = (
  backend: CheckpointBackend,
  explicit?: RunIndex,
  layout?: RunLayout,
): RunIndex => {
  if (explicit !== undefined) {
    return explicit;
  }
  return backend.kind === 'fs' && layout !== undefined
    ? new RunIndex({ runsDir: layout.runsDir })
    : new RunIndex();
};

export const resolveTraceSink = (
  runId: string,
  backend: CheckpointBackend,
  now: () => number,
  layout?: RunLayout,
): JsonlTraceSink =>
  new JsonlTraceSink({
    runId,
    now,
    ...(backend.kind === 'fs' && layout !== undefined ? { filePath: layout.traceFile(runId) } : {}),
  });

export const admitRequest = async (
  backend: CheckpointBackend,
  scopeKey: string,
  meta: { readonly requestId: string; readonly runId: string; readonly kind: 'start' | 'send' },
  now: () => number,
): Promise<RequestAdmissionResult> => {
  const record = { ...meta, admittedAt: new Date(now()).toISOString() };
  return backend.admitRequest(scopeKey, record);
};

export const prepareRunArtifacts = async (
  backend: CheckpointBackend,
  runId: string,
  layout?: RunLayout,
): Promise<void> => {
  if (backend.kind === 'fs' && layout !== undefined) {
    await mkdir(layout.runDir(runId), { recursive: true });
    await appendFile(layout.effectsFile(runId), '', 'utf8');
  }
};
