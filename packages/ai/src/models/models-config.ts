import type { Api, ModelInputModality, ModelType } from '@earendil-works/pi-ai';
import { type ConfigIssue, type ConfigIssueContext, ConfigValidationError } from '@zf/config';
import {
  type CustomModelCost,
  isNonEmpty,
  isPositive,
  isRecord,
  parseCostEntry,
  parseHeaderMap,
  parseModalityList,
  parseModelType,
  type ReportIssue,
} from './models-config-fields.ts';

export type { CustomModelCost };

export interface CustomModelEntry {
  readonly id: string;
  readonly name?: string;
  readonly api?: Api;
  readonly type?: ModelType;
  readonly baseUrl?: string;
  readonly reasoning?: boolean;
  readonly input?: readonly ModelInputModality[];
  readonly output?: readonly ('text' | 'image')[];
  readonly cost?: CustomModelCost;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface CustomProviderConfig {
  readonly name?: string;
  readonly baseUrl?: string;
  readonly api?: Api;
  readonly apiKey?: string;
  readonly authHeader?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
  readonly models?: readonly CustomModelEntry[];
}

export interface ModelsFileConfig {
  readonly providers: Readonly<Record<string, CustomProviderConfig>>;
}

class ModelsConfigParser {
  readonly #context: ConfigIssueContext;
  readonly #issues: ConfigIssue[] = [];

  public constructor(context: ConfigIssueContext = {}) {
    this.#context = context;
  }

  public parse(input: unknown): ModelsFileConfig {
    if (!isRecord(input) || !isRecord(input['providers'])) {
      this.#report(isRecord(input) ? 'providers' : '', 'Expected object with "providers" map');
      throw new ConfigValidationError(this.#issues, 'Invalid models configuration');
    }
    const providers: Record<string, CustomProviderConfig> = {};
    for (const [id, raw] of Object.entries(input['providers'])) {
      if (id.trim().length === 0) {
        this.#report('providers', 'Provider id must be non-empty');
      } else {
        providers[id] = this.#parseProvider(raw, `providers.${id}`);
      }
    }
    if (this.#issues.length > 0) {
      throw new ConfigValidationError(this.#issues, 'Invalid models configuration');
    }
    return { providers };
  }

  #parseProvider(raw: unknown, path: string): CustomProviderConfig {
    if (!isRecord(raw)) {
      this.#report(path, 'Expected provider configuration object');
      return {};
    }
    const authHeader = raw['authHeader'];
    if (authHeader !== undefined && typeof authHeader !== 'boolean') {
      this.#report(`${path}.authHeader`, 'Expected boolean');
    }
    const headers = parseHeaderMap(raw['headers'], `${path}.headers`, this.#report);
    const models = this.#parseModels(raw['models'], `${path}.models`);
    return {
      ...this.#readFields(raw, ['name', 'baseUrl', 'api', 'apiKey'], path, isNonEmpty),
      ...(typeof authHeader === 'boolean' ? { authHeader } : {}),
      ...(headers !== undefined ? { headers } : {}),
      ...(models !== undefined ? { models } : {}),
    };
  }

  #parseModels(raw: unknown, path: string): readonly CustomModelEntry[] | undefined {
    if (raw === undefined) {
      return undefined;
    }
    if (!Array.isArray(raw)) {
      this.#report(path, 'Expected array of model entries');
      return undefined;
    }
    return raw
      .map((item, idx) => this.#parseModel(item, `${path}[${String(idx)}]`))
      .filter((entry): entry is CustomModelEntry => entry !== undefined);
  }

  #parseModel(raw: unknown, path: string): CustomModelEntry | undefined {
    if (!isRecord(raw) || !isNonEmpty(raw['id'])) {
      this.#report(isRecord(raw) ? `${path}.id` : path, 'Expected model with non-empty "id"');
      return undefined;
    }
    const type = parseModelType(raw['type'], `${path}.type`, this.#report);
    const reasoning = raw['reasoning'];
    if (reasoning !== undefined && typeof reasoning !== 'boolean') {
      this.#report(`${path}.reasoning`, 'Expected boolean');
    }
    return {
      id: raw['id'],
      ...this.#readFields(raw, ['name', 'api', 'baseUrl'], path, isNonEmpty),
      ...this.#readFields(raw, ['contextWindow', 'maxTokens'], path, isPositive),
      ...(type !== undefined ? { type } : {}),
      ...(typeof reasoning === 'boolean' ? { reasoning } : {}),
      ...this.#parseModelStructs(raw, path),
    };
  }

  #parseModelStructs(raw: Record<string, unknown>, path: string): Omit<CustomModelEntry, 'id'> {
    const input = parseModalityList(raw['input'], `${path}.input`, this.#report);
    const output = parseModalityList(raw['output'], `${path}.output`, this.#report);
    const cost = parseCostEntry(raw['cost'], `${path}.cost`, this.#report);
    const headers = parseHeaderMap(raw['headers'], `${path}.headers`, this.#report);
    return {
      ...(input !== undefined ? { input } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(cost !== undefined ? { cost } : {}),
      ...(headers !== undefined ? { headers } : {}),
    };
  }

  #readFields<TKey extends string, TVal>(
    raw: Record<string, unknown>,
    keys: readonly TKey[],
    path: string,
    guard: (value: unknown) => value is TVal,
  ): Partial<Record<TKey, TVal>> {
    const out: Partial<Record<TKey, TVal>> = {};
    for (const key of keys) {
      const val = raw[key];
      if (val !== undefined) {
        if (guard(val)) {
          out[key] = val;
        } else {
          this.#report(`${path}.${key}`, 'Invalid field value');
        }
      }
    }
    return out;
  }

  readonly #report: ReportIssue = (path, message) => {
    this.#issues.push({
      path,
      message,
      code: 'invalid_models_config',
      ...(this.#context.file !== undefined ? { file: this.#context.file } : {}),
      ...(this.#context.scope !== undefined ? { scope: this.#context.scope } : {}),
    });
  };
}

export const parseModelsConfig = (
  input: unknown,
  context: ConfigIssueContext = {},
): ModelsFileConfig => new ModelsConfigParser(context).parse(input);
