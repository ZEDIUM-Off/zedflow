import { isModelEnabled, modelReferenceKey, type ModelReference } from '@zf/ai';
import type { ModelCatalogConfig } from '@zf/config';
import type { AgentConfigureInput, AgentContext } from './config.ts';

/** Keeps live catalog objects out of durable context and intersects definition and run restrictions. */
export class AgentModelPolicy {
  readonly #config: AgentConfigureInput;

  public constructor(config: AgentConfigureInput) {
    this.#config = config;
  }

  public validate(ref: ModelReference, runPolicy?: ModelCatalogConfig): void {
    if (!isModelEnabled(ref, this.#config.modelCatalog) || !isModelEnabled(ref, runPolicy)) {
      throw new Error('Model is disabled by the agent catalog');
    }
    this.#config.catalog?.resolve(ref);
    this.#config.validateModel?.(ref);
  }

  public accepts(context: AgentContext, ref: ModelReference): boolean {
    try {
      this.validate(ref, context.modelCatalog);
      return (
        (this.#config.modelSelection !== 'fixed' && context.modelSelection !== 'fixed') ||
        modelReferenceKey(ref) === modelReferenceKey(context.model)
      );
    } catch {
      return false;
    }
  }
}
