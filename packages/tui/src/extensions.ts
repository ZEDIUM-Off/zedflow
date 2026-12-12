import type { PublicEvent, RunView } from '@zf/client';
import type { TuiBlock, TuiExtension, TuiMatch, TuiRenderer } from './types.ts';
import { isAgent } from './presentation.ts';
import { agentExtension } from './agent.ts';
import { errorText, jsonText } from './safe-text.ts';

const contractMatches = (match: TuiMatch, view: RunView): boolean =>
  match.contract === undefined ||
  (match.contract.id === view.contract?.id && match.contract.version === view.contract.version);

const matches = (match: TuiMatch | undefined, view: RunView, event?: PublicEvent): boolean => {
  if (!match) {
    return true;
  }
  const checks = [
    match.machineId === undefined || match.machineId === view.machineId,
    contractMatches(match, view),
    match.actor === undefined || match.actor === view.actorStatus,
    match.state === undefined || match.state(view.state),
    match.tool === undefined || match.tool === event?.['tool'],
  ];
  return checks.every(Boolean);
};

interface ExtensionInstance {
  readonly definition: TuiExtension;
  readonly renderer: TuiRenderer;
}

const extensionError = (id: string, error: unknown): TuiBlock => ({
  key: `${id}:error`,
  text: `Extension ${id}: ${errorText(error)}`,
});

const instantiate = (definition: TuiExtension): ExtensionInstance => {
  try {
    return { definition, renderer: definition.create() };
  } catch (error) {
    return {
      definition: { id: definition.id, create: definition.create },
      renderer: { view: () => [{ key: 'error', text: extensionError(definition.id, error).text }] },
    };
  }
};

export class Extensions {
  readonly #instances: readonly ExtensionInstance[];

  public constructor(extensions: readonly TuiExtension[]) {
    const definitions = extensions.includes(agentExtension)
      ? extensions
      : [...extensions, agentExtension];
    if (new Set(definitions.map(({ id }) => id)).size !== definitions.length) {
      throw new Error('TUI extension ids must be unique (agent is reserved)');
    }
    this.#instances = definitions.map(instantiate);
  }

  public view(view: RunView): readonly TuiBlock[] {
    const blocks = this.#render(view);
    return blocks.length > 0 || isAgent(view)
      ? blocks
      : [{ key: 'projection', text: jsonText(view.data) }];
  }

  public event(event: PublicEvent, view: RunView): readonly TuiBlock[] {
    const blocks = this.#render(view, event);
    return blocks.length > 0 || isAgent(view) ? blocks : [{ text: jsonText(event) }];
  }

  public submit(text: string, view: RunView): PublicEvent | undefined {
    for (const { definition, renderer } of this.#instances) {
      try {
        if (!matches(definition.match, view)) {
          continue;
        }
        const event = renderer.submit?.(text, view);
        if (event) {
          return event;
        }
      } catch (error) {
        throw new Error(extensionError(definition.id, error).text);
      }
    }
    return undefined;
  }

  public panel(id: string, view: RunView): TuiRenderer['panel'] {
    const instance = this.#instances.find((item) => item.definition.id === id);
    return instance && matches(instance.definition.match, view)
      ? instance.renderer.panel
      : undefined;
  }

  public reset(): readonly TuiBlock[] {
    return this.#instances.flatMap(({ definition, renderer }) => {
      try {
        renderer.reset?.();
        return [];
      } catch (error) {
        return [extensionError(definition.id, error)];
      }
    });
  }

  #render(view: RunView, event?: PublicEvent): readonly TuiBlock[] {
    return this.#instances.flatMap(({ definition, renderer }) => {
      try {
        if (!matches(definition.match, view, event)) {
          return [];
        }
        const blocks = event ? renderer.event?.(event, view) : renderer.view?.(view);
        return (blocks ?? []).map((block) => ({
          ...block,
          ...(block.key === undefined ? {} : { key: `${definition.id}:${block.key}` }),
        }));
      } catch (error) {
        return [extensionError(definition.id, error)];
      }
    });
  }
}
