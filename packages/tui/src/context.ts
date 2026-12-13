import type { RunTarget, RunView, ZedflowClient } from '@zf/client';
import type { Screen } from './screen.ts';
import type { Extensions } from './extensions.ts';
import type { TuiAuthCapability } from './types.ts';

export interface TuiContext {
  readonly client: ZedflowClient;
  readonly target: RunTarget;
  readonly screen: Screen;
  readonly extensions: Extensions;
  readonly auth?: TuiAuthCapability;
  readonly view: () => RunView;
  readonly exit: () => void;
  readonly closed: () => boolean;
}
