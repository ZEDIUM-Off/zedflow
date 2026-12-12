import { defineConfig } from '@zf/config';
import { defineTool } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, setup, types } from 'xstate';
import { z } from 'zod';
import { storeClient } from '../clients/index.ts';
import { defineMachinePackage } from './machine-package.ts';

describe('defineMachinePackage', () => {
  test('validates package metadata and preserves native XState v6 machine semantics', () => {
    const config = defineConfig({
      schema: z.object({ maxSteps: z.number().int().positive().default(3) }),
      defaults: { maxSteps: 3 },
    });
    const pingTool = defineTool({
      name: 'ping',
      description: 'Ping tool',
      input: z.object({}),
      output: z.string(),
      replay: 'safe',
      run: () => 'pong',
    });

    const pkg = defineMachinePackage({
      id: 'sample-workflow',
      client: storeClient,
      version: '1.2.0',
      description: 'Sample native workflow',
      config,
      tools: [pingTool],
      tags: ['workflow'],
      createLogic: (resolved) =>
        setup({ schemas: { context: types<{ limit: number }>() } }).createMachine({
          id: 'sample-workflow',
          context: { limit: resolved.maxSteps },
          initial: 'ready',
          states: { ready: { type: 'final', output: ({ context }) => context.limit } },
        }),
    });

    expect(pkg.id).toBe('sample-workflow');
    expect(pkg.version).toBe('1.2.0');
    expect(pkg.client).toBe(storeClient);
    expect(pkg.tools).toHaveLength(1);
    expect(Object.isFrozen(pkg)).toBe(true);

    const logic = pkg.createLogic(config.parse({ maxSteps: 5 }));
    const actor = createActor(logic).start();
    expect(actor.getSnapshot().output).toBe(5);
  });

  test('rejects invalid machine ids and blank descriptions', () => {
    const dummy = () => setup({}).createMachine({ initial: 'a', states: { a: {} } });
    expect(() =>
      defineMachinePackage({ id: 'Invalid_ID', description: 'Valid', createLogic: dummy }),
    ).toThrow(/lowercase ASCII/);
    expect(() =>
      defineMachinePackage({ id: 'valid-id', description: '   ', createLogic: dummy }),
    ).toThrow();
  });
});
