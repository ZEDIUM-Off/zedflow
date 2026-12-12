import { isModelEnabled } from '@zf/ai';
import { setTimeout as wait } from 'node:timers/promises';
import { type AnyActorLogic, createActor, StateMachine, toPromise } from 'xstate';
import { type CodemodeTool, schemaToType } from '@zf/tools';
import { modelRefSchema, thinkingLevelSchema } from '@zf/config';
import { z } from 'zod';
import { listSkillFiles, readSkill } from '../skills/index.ts';
import type { CodeContext } from './types.ts';

const modelRef = z.union([modelRefSchema, z.string().min(1)]);
const image = z.strictObject({ mimeType: z.string(), data: z.string() });
const common = { modelRef, prompt: z.string() };
const message = z
  .object({
    role: z.enum(['user', 'assistant', 'toolResult']),
    content: z.string(),
    timestamp: z.number(),
    images: z.array(image).optional(),
  })
  .passthrough();
const operations = {
  modelCall: {
    input: z.strictObject({
      modelRef,
      request: z.strictObject({
        systemPrompt: z.string(),
        messages: z.array(message),
        tools: z.array(z.unknown()),
        provenance: z.array(z.unknown()),
      }),
      temperature: z.number().optional(),
      maxTokens: z.number().int().positive().optional(),
      thinkingLevel: thinkingLevelSchema.optional(),
      toolChoice: z.enum(['none', 'auto']).optional(),
      metadata: z.record(z.string(), z.unknown()).optional(),
    }),
    result:
      '{text:string;modelRef:string;usage:Usage;stopReason:string;errorMessage?:string;toolCalls:readonly unknown[]}',
  },
  classifyCall: {
    input: z.strictObject({
      ...common,
      labels: z.array(z.string()).min(1),
      instructions: z.string().optional(),
      context: z.record(z.string(), z.unknown()).optional(),
      temperature: z.number().optional(),
    }),
    result: '{label:string;modelRef:string;raw:string;confidence?:number;usage?:Usage}',
  },
  imageCall: {
    input: z.strictObject({
      ...common,
      images: z.array(image).optional(),
      systemPrompt: z.string().optional(),
      maxTokens: z.number().int().positive().optional(),
      metadata: z.record(z.string(), z.unknown()).optional(),
    }),
    result:
      '{text:string;images:{mimeType:string;data:string}[];modelRef:string;stopReason:string;usage?:Usage}',
  },
};

const runActor = async (
  logic: AnyActorLogic,
  input: unknown,
  signal: AbortSignal,
): Promise<unknown> => {
  signal.throwIfAborted();
  const actor = createActor(logic, { input });
  const stop = (): void => {
    actor.stop();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const done = toPromise(actor);
    actor.start();
    return await done;
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
};

const assertLeaf = (logic: AnyActorLogic, visited = new Set<AnyActorLogic>()): void => {
  if (visited.has(logic)) {
    return;
  }
  visited.add(logic);
  if ('id' in logic && logic.id === 'codeCall') {
    throw new Error('Registered machines cannot recursively invoke codeCall');
  }
  if (logic instanceof StateMachine) {
    for (const child of Object.values(logic.sources.actors)) {
      assertLeaf(child, visited);
    }
  }
};

interface Binding {
  readonly name: string;
  readonly declaration: string;
  readonly call: CodemodeTool;
}
// Limit the VM and its durable journal to public response fields.
const publicResult = (result: unknown): unknown => {
  if (typeof result !== 'object' || !result || !('thinking' in result)) {
    return result;
  }
  const { thinking, ...visible } = result;
  void thinking;
  return visible;
};

const kitBindings = (ctx: CodeContext): Binding[] =>
  Object.entries(operations).flatMap(([name, op]) => {
    const logic = ctx.options.actors?.[name as keyof typeof operations];
    if (!logic) {
      return [];
    }
    const input = schemaToType(z.toJSONSchema(op.input, { io: 'input' }));
    return [
      {
        name,
        declaration: `export function ${name}(input:${input}):Promise<${op.result}>;`,
        call: {
          name: `__kit_${name}`,
          execute: (args, { signal }) => {
            const parsed = op.input.parse(args);
            if (!isModelEnabled(parsed.modelRef, ctx.input.modelCatalog)) {
              throw new Error('Model is disabled by the agent catalog');
            }
            ctx.options.validateModel?.(parsed.modelRef);
            return runActor(logic, parsed, signal).then(publicResult);
          },
        },
      },
    ];
  });

const machineBindings = (ctx: CodeContext): Binding[] =>
  Object.entries(ctx.options.machines ?? {}).map(([name, logic]) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
      throw new Error(`Invalid machine name: ${name}`);
    }
    assertLeaf(logic);
    return {
      name,
      declaration: `export function ${name}(input:unknown):Promise<unknown>;`,
      call: {
        name: `__machine_${name}`,
        execute: (args, { signal }) => runActor(logic, args, signal),
      },
    };
  });

const asModule = (bindings: Binding[]): { expression: string; declaration: string } => ({
  expression: `({${bindings.map(({ name, call }) => `${name}:${call.name}`).join(',')}})`,
  declaration: `type Usage={inputTokens:number;outputTokens:number;totalTokens:number;costUsd:number;cacheRead:number;cacheWrite:number};\n${bindings.map((b) => b.declaration).join('\n')}\nexport {};`,
});

export const capabilities = (
  ctx: CodeContext,
): { globals: CodemodeTool[]; modules: Record<string, ReturnType<typeof asModule>> } => {
  const kit = kitBindings(ctx);
  const machines = machineBindings(ctx);
  return {
    globals: [
      ...[...kit, ...machines].map((b) => b.call),
      {
        name: '__clock',
        execute: async (ms, { signal }) => {
          await wait(z.number().min(0).max(2147483647).parse(ms), undefined, { signal });
          return null;
        },
      },
    ],
    modules: { 'zf:kit': asModule(kit), 'zf:machines': asModule(machines) },
  };
};

export const skillBindings = ({ options: { skills } }: CodeContext): CodemodeTool[] =>
  skills === undefined
    ? []
    : [
        {
          name: 'skills.list',
          signature: '(name:string):Promise<string[]>',
          execute: (arg) => listSkillFiles(skills, z.string().parse(arg)),
        },
        {
          name: 'skills.read',
          spread: true,
          signature: '(name:string,path?:string):Promise<string>',
          execute: (args) => {
            const [name, path] = z.tuple([z.string()], z.string()).parse(args);
            return readSkill(skills, name, path);
          },
        },
      ];
