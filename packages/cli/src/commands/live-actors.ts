import { CredentialBarrier, LayeredCredentialStore, ModelRegistry } from '@zf/ai';
import {
  createKitActors,
  type KitActors,
  PiClassifyCaller,
  PiImageCaller,
  PiModelCaller,
  RegistryToolExecutor,
} from '@zf/kit';
import type { ToolRegistry } from '@zf/tools';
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
  public async build(
    ctx: CliContext,
    machineId: string,
    config: Readonly<Record<string, unknown>>,
    tools: ToolRegistry,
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
      modelCaller: new PiModelCaller({ registry, credentials: barrier }),
      classifyCaller: new PiClassifyCaller({ registry, credentials: barrier }),
      imageCaller: new PiImageCaller({ registry, credentials: barrier }),
      toolExecutor: new RegistryToolExecutor({ registry: tools, credentials: barrier }),
    });
  }
}
