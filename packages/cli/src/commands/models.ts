import {
  type AnyModel,
  getModelType,
  inferModelCapabilities,
  LayeredCredentialStore,
  ModelRegistry,
} from '@zf/ai';
import type { ParsedCliArgs } from '../args/parser.ts';
import type { CliContext } from './context.ts';

interface ModelSummary {
  readonly ref: string;
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly capabilities: readonly string[];
}

const summarizeModel = (model: AnyModel): ModelSummary => ({
  ref: `${model.provider}/${model.id}`,
  provider: model.provider,
  id: model.id,
  name: model.name,
  type: getModelType(model),
  capabilities: inferModelCapabilities(model),
});

const formatModelsList = (models: readonly ModelSummary[]): string => {
  if (models.length === 0) {
    return 'No models found.';
  }
  return models
    .map((model) => `${model.ref}  [${model.type}]  (${model.capabilities.join(', ')})`)
    .join('\n');
};

export class ModelsCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action === 'list') {
      return this.#list(ctx, parsed);
    }
    if (action === 'check') {
      return this.#check(ctx, parsed);
    }
    ctx.presenter.error('Usage: zf models <list [--provider <name>]|check <provider/id>>');
    return 1;
  }

  async #loadRegistry(ctx: CliContext): Promise<ModelRegistry> {
    const registry = new ModelRegistry();
    await registry.loadFromPaths(ctx.paths);
    return registry;
  }

  async #list(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const registry = await this.#loadRegistry(ctx);
    const provider = parsed.flags.provider;
    const models = registry
      .list(provider !== undefined ? { provider } : {})
      .map(summarizeModel)
      .sort((left, right) => left.ref.localeCompare(right.ref));
    ctx.presenter.data({ models }, formatModelsList(models));
    return 0;
  }

  async #check(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const ref = parsed.subargs[1];
    if (ref === undefined || ref.length === 0) {
      ctx.presenter.error('Usage: zf models check <provider/id>');
      return 1;
    }
    const model = (await this.#loadRegistry(ctx)).resolve(ref);
    const credential = await new LayeredCredentialStore({
      paths: ctx.paths,
      env: ctx.env,
    }).resolveWithProvenance(model.provider);
    const summary = summarizeModel(model);
    const authLabel =
      credential !== undefined ? `authenticated (${credential.scope})` : 'no credentials';
    ctx.presenter.data(
      {
        ...summary,
        authenticated: credential !== undefined,
        ...(credential !== undefined ? { authScope: credential.scope } : {}),
      },
      `${summary.ref} [${summary.type}] - ${authLabel}`,
    );
    return 0;
  }
}
