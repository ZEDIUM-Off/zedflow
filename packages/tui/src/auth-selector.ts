import { truncateToWidth, type Focusable } from '@earendil-works/pi-tui';
import { OAuthSelectorComponent } from './pi-components.ts';
import { cleanAuthLine } from './auth-prompt.ts';
import { styledLine } from './rich-text.ts';
import type { TuiAuthProvider, TuiPanel } from './types.ts';

type SelectorProviders = ConstructorParameters<typeof OAuthSelectorComponent>[1];

export interface AuthSelectorOptions {
  readonly providers: readonly TuiAuthProvider[];
  readonly initialQuery: string;
  readonly onSelect: (provider: TuiAuthProvider) => void;
  readonly onCancel: () => void;
}

const toSelectorStatus = (
  status: TuiAuthProvider['status'],
): SelectorProviders[number]['status'] => {
  if (status === undefined) {
    return undefined;
  }
  if (status.kind === 'unresolved') {
    return { kind: 'unresolved' };
  }
  return {
    kind: 'configured',
    type: status.type ?? 'oauth',
    ...(status.source !== undefined ? { source: cleanAuthLine(status.source) } : {}),
  };
};

const toSelectorProvider = (provider: TuiAuthProvider): SelectorProviders[number] => {
  const status = toSelectorStatus(provider.status);
  return {
    id: cleanAuthLine(provider.id),
    name: cleanAuthLine(provider.name),
    authType: 'oauth',
    ...(provider.isSubscription !== undefined ? { subscription: provider.isSubscription } : {}),
    ...(status !== undefined ? { status } : {}),
  };
};

/** Wraps Pi's OAuthSelectorComponent with sanitized labels and SGR-only rendered lines. */
export class AuthSelectorPanel implements TuiPanel, Focusable {
  public readonly capturesViewportInput = true;
  readonly #selector: OAuthSelectorComponent;

  public constructor(options: AuthSelectorOptions) {
    this.#selector = new OAuthSelectorComponent(
      'login',
      options.providers.map(toSelectorProvider),
      (providerId) => {
        const selected = options.providers.find((item) => cleanAuthLine(item.id) === providerId);
        if (selected) {
          options.onSelect(selected);
        }
      },
      options.onCancel,
      cleanAuthLine(options.initialQuery),
    );
  }

  public get focused(): boolean {
    return this.#selector.focused;
  }

  public set focused(value: boolean) {
    this.#selector.focused = value;
  }

  public render(width: number): readonly string[] {
    return this.#selector.render(width).map((line) => truncateToWidth(styledLine(line), width));
  }

  public handleInput(data: string): void {
    this.#selector.handleInput(data);
  }

  public invalidate(): void {
    this.#selector.invalidate();
  }

  public dispose(): void {
    this.#selector.dispose();
  }
}
