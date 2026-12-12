import type { AuthInteraction } from '@zf/ai';
import type { DiskScope, ScopePaths } from '@zf/config';
import type { KitActors } from '@zf/kit';
import type { CliPresenter } from '../output/presenter.ts';

export interface CliContext {
  readonly clientCatalog?: boolean;
  readonly paths: ScopePaths;
  readonly presenter: CliPresenter;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly kitActors?: Partial<KitActors>;
  readonly authInteraction?: AuthInteraction;
}

export const parseScopeOption = (raw: string | undefined, fallback: DiskScope): DiskScope => {
  if (raw === undefined) {
    return fallback;
  }
  if (raw === 'global' || raw === 'project') {
    return raw;
  }
  throw new Error(`Invalid scope "${raw}": expected "global" or "project"`);
};
