import { join } from 'node:path';
import { CredentialBarrier, LayeredCredentialStore, ModelRegistry } from '@zf/ai';
import {
  createKitActors,
  CodeArchive,
  type KitActors,
  PiClassifyCaller,
  PiImageCaller,
  PiModelCaller,
  DirectToolExecutor,
} from '@zf/kit';
import type { ZedflowTool } from '@zf/tools';
import { readAuthBindings } from './auth-status.ts';
import type { CliContext } from './context.ts';

const sealCredentials = async (
  store: LayeredCredentialStore,
  barrier: CredentialBarrier,
): Promise<void> => {
  for (const info of await store.list()) {
    const cred = (await store.resolveWithProvenance(info.providerId))?.credential;
    if (cred?.type === 'api_key' && cred.key !== undefined) {
      barrier.seal(info.providerId, { apiKey: cred.key });
    } else if (cred?.type === 'oauth') {
      barrier.seal(info.providerId, { access: cred.access, refresh: cred.refresh });
    }
  }
};

export class LiveActorFactory {
  readonly #runsDir: string | undefined;
  public constructor(runsDir?: string) {
    this.#runsDir = runsDir;
  }
  public async build(
    ctx: CliContext,
    machineId: string,
    config: Readonly<Record<string, unknown>>,
    tools: readonly ZedflowTool[],
  ): Promise<KitActors> {
    const store = new LayeredCredentialStore({
      paths: ctx.paths,
      env: ctx.env,
      machineId,
      ...readAuthBindings(config),
    });
    const barrier = new CredentialBarrier();
    await sealCredentials(store, barrier);
    const registry = new ModelRegistry({ credentials: store.toPiCredentialStore() });
    await registry.loadFromPaths(ctx.paths);
    return createKitActors({
      code: {
        archive: new CodeArchive(this.#runsDir ? join(this.#runsDir, '.code') : undefined),
      },
      modelCaller: new PiModelCaller({ registry, credentials: barrier }),
      classifyCaller: new PiClassifyCaller({ registry, credentials: barrier }),
      imageCaller: new PiImageCaller({ registry, credentials: barrier }),
      toolExecutor: new DirectToolExecutor({ tools, credentials: barrier }),
    });
  }
}
