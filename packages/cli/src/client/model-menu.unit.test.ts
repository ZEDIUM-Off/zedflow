import {
  intersectModelCatalogs,
  ModelRegistry,
  RegistryModelCatalog,
  type ModelAvailability,
} from '@zf/ai';
import type { ClientDefinition } from '@zf/client';
import { agentMachine } from '@zf/machines/agent';
import { createMachine } from 'xstate';
import { describe, expect, test, vi } from 'vite-plus/test';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { eventGuardFor } from '../host/options.ts';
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

const makeConfiguredAgent = () => {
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
  return agentMachine.configure({
    catalog: intersectModelCatalogs(explicit, hostCatalog()),
    modelCatalog: { disabled: ['openai/gpt-4.1'] },
  });
};

const makeBoundAgentClient = (availableRefs?: readonly string[]) => {
  const agent = makeConfiguredAgent();
  const availability = availableRefs ? fakeAvailability(availableRefs) : undefined;
  const client = runtimeClient(discovered(), agent, availability);
  const setModelGuard = client ? eventGuardFor(client, 'SET_MODEL') : undefined;
  if (!client?.query || !setModelGuard) {
    throw new Error('Expected bound agent client');
  }
  return { client, setModelGuard };
};

describe('runtimeClient model menu', () => {
  test('intersects composed catalog, machine/context policies, and availability consistently', async () => {
    const { client, setModelGuard } = makeBoundAgentClient(['openai/gpt-4o', 'openai/gpt-4.1']);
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
    expect(await setModelGuard(snapshot, { type: 'SET_MODEL', model: 'openai/gpt-4o' })).toBe(true);
    expect(await setModelGuard(snapshot, { type: 'SET_MODEL', model: 'openai/gpt-4.1' })).toBe(
      false,
    );
    expect(await setModelGuard(snapshot, { type: 'SET_MODEL', model: 'openai/img' })).toBe(false);
    expect(await setModelGuard(snapshot, { type: 'SET_MODEL', model: 'anthropic/claude' })).toBe(
      false,
    );
    expect(await setModelGuard(snapshot, { type: 'SET_MODEL', model: 'invalid' })).toBe(false);
    expect(eventGuardFor(client, 'PROMPT')).toBeUndefined();
    for (const inherited of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(eventGuardFor(client, inherited)).toBeUndefined();
    }
  });

  test('fails closed with empty models and rejected SET_MODEL when availability is missing', async () => {
    const { client, setModelGuard } = makeBoundAgentClient();
    const snapshot = {
      context: { model: 'openai/gpt-4o', modelCatalog: { providers: ['openai', 'anthropic'] } },
    };
    const page = await client.query?.(snapshot, {
      projectId: 'p',
      runId: 'r',
      name: 'models',
      limit: 50,
    });
    expect(page?.items).toEqual([]);
    expect(await setModelGuard(snapshot, { type: 'SET_MODEL', model: 'openai/gpt-4o' })).toBe(
      false,
    );
  });

  test('enforces fixed selection consistently across query and SET_MODEL guard', async () => {
    const { client, setModelGuard } = makeBoundAgentClient(['openai/gpt-4o']);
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
    expect(await setModelGuard(unauthFixed, { type: 'SET_MODEL', model: 'openai/gpt-4o' })).toBe(
      false,
    );
    expect(await setModelGuard(unauthFixed, { type: 'SET_MODEL', model: 'anthropic/claude' })).toBe(
      false,
    );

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
    expect(await setModelGuard(authFixed, { type: 'SET_MODEL', model: 'openai/gpt-4o' })).toBe(
      true,
    );
  });

  test('leaves non-agent machines and generic client definitions unchanged', () => {
    const plain = createMachine({ id: 'plain' });
    expect(runtimeClient(discovered('plain'), plain)).toBeUndefined();

    const genericDef: ClientDefinition = {
      contract: {
        id: 'counter',
        version: 1,
        events: { INCREMENT: { kind: 'action' } },
        queries: [],
      },
      project: () => ({}),
      parseEvent: () => ({ type: 'INCREMENT' }),
    };
    const counter = Object.assign(createMachine({ id: 'counter' }), { client: genericDef });
    const result = runtimeClient(discovered('counter'), counter);
    expect(result).toBe(genericDef);
    expect(result?.eventGuards).toBeUndefined();
    expect(result ? eventGuardFor(result, 'INCREMENT') : null).toBeUndefined();
    expect(result?.contract.queries).toEqual([]);
  });
});
