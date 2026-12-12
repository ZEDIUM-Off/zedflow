import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ModelRegistry, RegistryModelCatalog } from '@zf/ai';
import { DurableRunner, openFsBackend } from '@zf/durable';
import { bindKitActors, createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { agentMachine } from '@zf/machines/agent';
import { agentMachine as legacyAgent } from '@zf/machines/zf-agent';
import { describe, expect, test } from 'vite-plus/test';

const catalog = () =>
  new RegistryModelCatalog(
    new ModelRegistry({
      includeBuiltins: false,
      globalConfig: {
        providers: { local: { models: [{ id: 'a' }, { id: 'b' }, { id: 'disabled' }] } },
      },
    }),
    { disabled: ['local/disabled'] },
  );

const configured = () => agentMachine.configure({ defaultModel: 'local/a', catalog: catalog() });

describe('host model selection', () => {
  test('canonical export preserves compatibility and rejects unavailable changes without effects', () => {
    expect(agentMachine).toBe(legacyAgent);
    const fake = createFakeKitActors();
    const harness = new MachineTestHarness(configured(), { actors: fake.actors }).start();
    for (const model of ['local/disabled', 'local/missing', 'unknown/a', 'malformed']) {
      const event = { type: 'SET_MODEL' as const, model };
      expect(harness.snapshot().check(event)).toMatchObject({
        status: 'rejected',
        rejections: [{ source: 'agent', reasons: [{ type: 'agent.modelRejected' }] }],
      });
      harness.send(event);
      expect(harness.snapshot().context.model).toBe('local/a');
    }
    harness.send({ type: 'SET_MODEL', model: { provider: 'local', id: 'b' } });
    expect(harness.snapshot().context.model).toEqual({ provider: 'local', id: 'b' });
    expect(fake.modelCaller.calls).toHaveLength(0);
    harness.send({ type: 'RESET' });
    expect(harness.snapshot().context.model).toEqual({ provider: 'local', id: 'b' });
    harness.stop();
  });

  test('SET_MODEL affects the next invocation, never an in-flight call', async () => {
    const gate = new AbortController();
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise<void>((resolve) =>
            gate.signal.addEventListener('abort', () => resolve(), { once: true }),
          );
          return { text: 'first' };
        },
        { text: 'next' },
      ],
    });
    const harness = new MachineTestHarness(configured(), { actors: fake.actors }).start();
    harness.send({ type: 'PROMPT', text: 'start' });
    expect(fake.modelCaller.calls).toHaveLength(1);
    harness.send({ type: 'SET_MODEL', model: 'local/b' });
    harness.send({ type: 'STEER', text: 'continue' });
    expect(fake.modelCaller.calls[0]?.modelRef).toBe('local/a');
    expect(fake.modelCaller.calls).toHaveLength(1);
    gate.abort();
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);
    expect(fake.modelCaller.calls.map((call) => call.modelRef)).toEqual(['local/a', 'local/b']);
    harness.stop();
  });

  test('legacy model remains selectable; fixed mode is explicit and input can pick its initial model', () => {
    const selectable = new MachineTestHarness(agentMachine.configure({ model: 'legacy' })).start();
    selectable.send({ type: 'SET_MODEL', model: 'other-legacy' });
    expect(selectable.snapshot().context.model).toBe('other-legacy');
    selectable.stop();
    const fixed = new MachineTestHarness(configured().configure({ modelSelection: 'fixed' }), {
      input: { model: 'local/b', modelSelection: 'selectable' },
    }).start();
    expect(fixed.snapshot().context.model).toBe('local/b');
    expect(fixed.snapshot().check({ type: 'SET_MODEL', model: 'local/a' }).status).toBe('rejected');
    expect(
      fixed.snapshot().check({ type: 'SET_MODEL', model: { provider: 'local', id: 'b' } }).status,
    ).toBe('accepted');
    fixed.stop();
  });

  test('invocation defaultModel overrides definition defaults without overriding explicit input model', () => {
    const first = new MachineTestHarness(configured(), {
      input: { defaultModel: 'local/b' },
    }).start();
    expect(first.snapshot().context.model).toBe('local/b');
    first.stop();
    const second = new MachineTestHarness(configured(), {
      input: { defaultModel: 'local/b', model: 'local/a' },
    }).start();
    expect(second.snapshot().context.model).toBe('local/a');
    second.stop();
  });

  test('persists selection across an independent filesystem runner resume without storing the catalog', async () => {
    const root = await mkdtemp(join(process.cwd(), '.artifacts', 'model-resume-'));
    try {
      const firstFake = createFakeKitActors();
      const firstMachine = bindKitActors(configured(), firstFake.actors);
      const first = await DurableRunner.open(openFsBackend(root));
      const started = await first.start({ logic: firstMachine });
      const selected = await first.send(started.runId, firstMachine, {
        type: 'SET_MODEL',
        model: 'local/b',
      });
      expect(selected.snapshot.context.model).toBe('local/b');
      const nextFake = createFakeKitActors({ modelResponses: [{ text: 'resumed' }] });
      const nextMachine = bindKitActors(configured(), nextFake.actors);
      const next = await DurableRunner.open(openFsBackend(root));
      const resumed = await next.resume(started.runId, nextMachine);
      expect(resumed.snapshot.context.model).toBe('local/b');
      expect(JSON.stringify(resumed.snapshot)).not.toContain('piModels');
      expect(resumed.snapshot.context).not.toHaveProperty('catalog');
      const answered = await next.send(started.runId, nextMachine, {
        type: 'PROMPT',
        text: 'continue',
      });
      expect(answered.snapshot.context.lastReply).toBe('resumed');
      expect(nextFake.modelCaller.calls[0]?.modelRef).toBe('local/b');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

test('rebinding a broader host catalog cannot widen an injected restricted catalog', () => {
  const broad = new RegistryModelCatalog(
    new ModelRegistry({
      includeBuiltins: false,
      globalConfig: {
        providers: { local: { models: [{ id: 'a' }, { id: 'b' }, { id: 'disabled' }] } },
      },
    }),
  );
  const harness = new MachineTestHarness(configured().configure({ catalog: broad })).start();
  expect(harness.snapshot().check({ type: 'SET_MODEL', model: 'local/disabled' }).status).toBe(
    'rejected',
  );
  harness.send({ type: 'SET_MODEL', model: 'local/b' });
  expect(harness.snapshot().context.model).toBe('local/b');
  harness.stop();
});
