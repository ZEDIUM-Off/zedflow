import { join } from 'node:path';
import {
  CredentialBarrier,
  LayeredCredentialStore,
  ModelRegistry,
  RegistryModelCatalog,
  type ModelCatalog,
} from '@zf/ai';
import {
  createKitActors,
  CodeArchive,
  type KitActors,
  PiClassifyCaller,
  PiImageCaller,
  PiModelCaller,
  DirectToolExecutor,
} from '@zf/kit';
import { modelCatalogSchema } from '@zf/config';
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

const loadModelRegistry = async (
  ctx: CliContext,
  store: LayeredCredentialStore,
  config: Readonly<Record<string, unknown>>,
): Promise<{ registry: ModelRegistry; catalog: ModelCatalog | undefined }> => {
  const modelCatalog =
    config['modelCatalog'] === undefined
      ? undefined
      : modelCatalogSchema.parse(config['modelCatalog']);
  const registry = new ModelRegistry({
    credentials: store.toPiCredentialStore(),
    ...(modelCatalog ? { modelCatalog } : {}),
  });
  await registry.loadFromPaths(ctx.paths);
  return {
    registry,
    catalog:
      modelCatalog || ctx.clientCatalog
        ? new RegistryModelCatalog(registry, modelCatalog)
        : undefined,
  };
};

export class LiveActorFactory {
  readonly #runsDir: string | undefined;
  #catalog: ModelCatalog | undefined;

  public get catalog(): ModelCatalog | undefined {
    return this.#catalog;
  }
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
    const { registry, catalog } = await loadModelRegistry(ctx, store, config);
    this.#catalog = catalog;
    return createKitActors({
      code: {
        validateModel: (ref) => {
          catalog?.resolve(ref);
        },
        archive: new CodeArchive(this.#runsDir ? join(this.#runsDir, '.code') : undefined),
      },
      modelCaller: new PiModelCaller({ registry, credentials: barrier }),
      classifyCaller: new PiClassifyCaller({ registry, credentials: barrier }),
      imageCaller: new PiImageCaller({ registry, credentials: barrier }),
      toolExecutor: new DirectToolExecutor({ tools, credentials: barrier }),
    });
  }
}
