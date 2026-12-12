import type { RunInfo, StartRequest } from '@zf/client';
import type { HostCatalog } from './catalog.ts';
import type { HostReader } from './reader.ts';
import { toRunInfo } from './views.ts';

interface StartAdmission {
  readonly machineId: string;
  readonly result: Promise<RunInfo>;
}

/** Only in-flight starts are cached; settled retries re-read the durable identity and status. */
export class StartAdmissions {
  readonly #catalog: HostCatalog;
  readonly #reader: HostReader;
  readonly #pending = new Map<string, StartAdmission>();

  public constructor(catalog: HostCatalog, reader: HostReader) {
    this.#catalog = catalog;
    this.#reader = reader;
  }

  public start(
    request: StartRequest,
    launch: (runId: string) => Promise<RunInfo>,
  ): Promise<RunInfo> {
    const previous = this.#pending.get(request.requestId);
    if (previous !== undefined) {
      if (previous.machineId !== request.machineId) {
        throw new Error('requestId belongs to a different machine');
      }
      return previous.result;
    }
    const result = this.#start(request, launch).finally(() => {
      this.#pending.delete(request.requestId);
    });
    this.#pending.set(request.requestId, { machineId: request.machineId, result });
    return result;
  }

  async #start(
    request: StartRequest,
    launch: (runId: string) => Promise<RunInfo>,
  ): Promise<RunInfo> {
    for (const runner of this.#catalog.runners) {
      const previous = await runner.backend.loadRequest?.(`start:${request.requestId}`);
      if (previous !== undefined) {
        return this.#existing(request, previous.runId);
      }
    }
    const runId = `run-${globalThis.crypto.randomUUID()}`;
    // Reserve in the project backend, even when machines store checkpoints elsewhere.
    const admission = await this.#catalog.admissions.backend.admitRequest(
      `start:${request.requestId}`,
      {
        requestId: request.requestId,
        runId,
        kind: 'start',
        admittedAt: new Date().toISOString(),
      },
    );
    // Launch without a runner requestId so it cannot adopt a racing, unverified identity.
    return admission.admitted ? launch(runId) : this.#existing(request, admission.record.runId);
  }

  async #existing(request: StartRequest, runId: string): Promise<RunInfo> {
    // An admission alone has no machine identity. Never initialize an orphan on retry.
    const { stored } = await this.#catalog.locate(runId);
    if (stored.machineId !== request.machineId) {
      throw new Error('requestId belongs to a different machine');
    }
    return toRunInfo(await this.#reader.read({ projectId: request.projectId, runId }));
  }
}
