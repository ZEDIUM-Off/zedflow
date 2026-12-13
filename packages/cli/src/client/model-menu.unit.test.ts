import {
  intersectModelCatalogs,
  ModelRegistry,
  RegistryModelCatalog,
  type ModelAvailability,
} from '@zf/ai';
import { agentMachine } from '@zf/machines/agent';
import { createMachine } from 'xstate';
import { describe, expect, test, vi } from 'vite-plus/test';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { runtimeClient } from './model-menu.ts';

const discovered = (id = 'agent'): DiscoveredMachine => ({
  id,
  version: '0.1.0',
  description: 'Agent',
  scope: 'project',
  tags: [],
  source: 'fixture.ts',
});

const hostCatalog = () =>
  new RegistryModelCatalog(
    new ModelRegistry({
      includeBuiltins: false,
      globalConfig: {
        providers: {
          openai: {
            models: [
              { id: 'gpt-4o', name: 'GPT-4o' },
              { id: 'gpt-4.1', name: 'GPT-4.1' },
              { id: 'img', type: 'image' },
            ],
          },
          anthropic: { models: [{ id: 'claude', name: 'Claude' }] },
        },
      },
    }),
  );

const fakeAvailability = (availableRefs: readonly string[]): ModelAvailability => {
  const set = new Set(availableRefs);
  const all = availableRefs.map((ref) => {
    const slash = ref.indexOf('/');
    const provider = ref.slice(0, slash);
    const id = ref.slice(slash + 1);
    return { provider, id, name: id, type: 'chat' as const };
  });
  return {
    listAvailable: vi.fn<ModelAvailability['listAvailable']>(async (options) =>
      options?.provider ? all.filter((m) => m.provider === options.provider) : all,
    ),
    isAvailable: vi.fn<ModelAvailability['isAvailable']>(async (ref) => {
      const key = typeof ref === 'string' ? ref : `${ref.provider}/${ref.id}`;
      return set.has(key);
    }),
  };
};

const makeBoundAgentClient = (availableRefs: readonly string[]) => {
  const explicit = new RegistryModelCatalog(
    new ModelRegistry({
      includeBuiltins: false,
      globalConfig: {
        providers: {
          openai: {
            models: [
              { id: 'gpt-4o', name: 'GPT-4o' },
              { id: 'gpt-4.1', name: 'GPT-4.1' },
            ],
          },
          anthropic: { models: [{ id: 'claude', name: 'Claude' }] },
        },
      },
    }),
  );
  const agent = agentMachine.configure({
    catalog: intersectModelCatalogs(explicit, hostCatalog()),
    modelCatalog: { disabled: ['openai/gpt-4.1'] },
  });
  const client = runtimeClient(discovered(), agent, fakeAvailability(availableRefs));
  if (!client?.query || !client.allowEvent) {
    throw new Error('Expected bound agent client');
  }
  return client;
};

describe('runtimeClient model menu', () => {
  test('intersects composed catalog, machine/context policies, and availability consistently', async () => {
    const client = makeBoundAgentClient(['openai/gpt-4o', 'openai/gpt-4.1']);
    const snapshot = {
      context: { model: 'anthropic/claude', modelCatalog: { providers: ['openai', 'anthropic'] } },
    };
    const page = await client.query?.(snapshot, {
      projectId: 'p',
      runId: 'r',
      name: 'models',
      limit: 50,
    });
    expect(page?.items).toEqual([{ provider: 'openai', id: 'gpt-4o', name: 'GPT-4o' }]);
    expect(await client.allowEvent?.(snapshot, { type: 'SET_MODEL', model: 'openai/gpt-4o' })).toBe(
      true,
    );
    expect(
      await client.allowEvent?.(snapshot, { type: 'SET_MODEL', model: 'openai/gpt-4.1' }),
    ).toBe(false);
    expect(await client.allowEvent?.(snapshot, { type: 'SET_MODEL', model: 'openai/img' })).toBe(
      false,
    );
    expect(
      await client.allowEvent?.(snapshot, { type: 'SET_MODEL', model: 'anthropic/claude' }),
    ).toBe(false);
    expect(await client.allowEvent?.(snapshot, { type: 'SET_MODEL', model: 'invalid' })).toBe(
      false,
    );
    expect(await client.allowEvent?.(snapshot, { type: 'PROMPT', text: 'hi' })).toBe(true);
  });

  test('enforces fixed selection consistently across query and allowEvent', async () => {
    const client = makeBoundAgentClient(['openai/gpt-4o']);
    const unauthFixed = { context: { model: 'anthropic/claude', modelSelection: 'fixed' } };
    expect(
      (
        await client.query?.(unauthFixed, {
          projectId: 'p',
          runId: 'r',
          name: 'models',
          limit: 10,
        })
      )?.items,
    ).toEqual([]);
    expect(
      await client.allowEvent?.(unauthFixed, { type: 'SET_MODEL', model: 'openai/gpt-4o' }),
    ).toBe(false);
    expect(
      await client.allowEvent?.(unauthFixed, { type: 'SET_MODEL', model: 'anthropic/claude' }),
    ).toBe(false);

    const authFixed = { context: { model: 'openai/gpt-4o', modelSelection: 'fixed' } };
    expect(
      (
        await client.query?.(authFixed, {
          projectId: 'p',
          runId: 'r',
          name: 'models',
          limit: 10,
        })
      )?.items,
    ).toEqual([{ provider: 'openai', id: 'gpt-4o', name: 'GPT-4o' }]);
    expect(
      await client.allowEvent?.(authFixed, { type: 'SET_MODEL', model: 'openai/gpt-4o' }),
    ).toBe(true);
  });

  test('leaves non-agent machines unbound', () => {
    const plain = createMachine({ id: 'plain' });
    expect(runtimeClient(discovered('plain'), plain)).toBeUndefined();
  });
});
