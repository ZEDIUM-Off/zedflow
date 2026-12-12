import { schemaToType } from '@earendil-works/pi-codemode';
import { z } from 'zod';

interface Operation {
  readonly signature: string;
  readonly description: string;
  readonly execute: (input: unknown, signal: AbortSignal) => Promise<unknown>;
}

const operations = new WeakMap<object, Operation>();

/** Retain a public contract for host functions whose original TypeScript types were erased. */
export const sdkOperation = <Input extends z.ZodType, Output extends z.ZodType>(spec: {
  readonly input: Input;
  readonly output: Output;
  readonly description: string;
  readonly execute: (input: z.output<Input>, signal: AbortSignal) => Promise<z.input<Output>>;
}): ((input: z.input<Input>) => Promise<z.output<Output>>) => {
  const execute = async (input: unknown, signal: AbortSignal): Promise<z.output<Output>> => {
    signal.throwIfAborted();
    const result = await spec.execute(spec.input.parse(input), signal);
    signal.throwIfAborted();
    return spec.output.parse(result);
  };
  const call = (input: z.input<Input>): Promise<z.output<Output>> =>
    execute(input, new AbortController().signal);
  const input = schemaToType(z.toJSONSchema(spec.input, { io: 'input' }));
  const output = schemaToType(z.toJSONSchema(spec.output, { io: 'output' }));
  operations.set(call, {
    signature: `(input:${input}) => Promise<${output}>`,
    description: spec.description,
    execute,
  });
  return call;
};

export const operationFor = (fn: object): Operation | undefined => operations.get(fn);
