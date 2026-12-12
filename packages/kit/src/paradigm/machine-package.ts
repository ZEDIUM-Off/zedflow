import type { ClientDefinition } from '@zf/client';
import { type ConfigContract, machineIdSchema, parseWithSchema } from '@zf/config';
import type { ZedflowTool } from '@zf/tools';
import type { AnyActorLogic } from 'xstate';
import { z } from 'zod';

export interface DefineMachinePackageInput<
  TConfig = undefined,
  TLogic extends AnyActorLogic = AnyActorLogic,
  TConfigInput = TConfig,
> {
  readonly id: string;
  readonly version?: string;
  readonly description: string;
  readonly config?: ConfigContract<TConfig, TConfigInput>;
  readonly client?: ClientDefinition;
  readonly tools?: readonly ZedflowTool[];
  readonly tags?: readonly string[];
  readonly createLogic: (config: TConfig) => TLogic;
}

export interface MachinePackageDefinition<
  TConfig = undefined,
  TLogic extends AnyActorLogic = AnyActorLogic,
  TConfigInput = TConfig,
> {
  readonly id: string;
  readonly version: string;
  readonly description: string;
  readonly config?: ConfigContract<TConfig, TConfigInput>;
  readonly client?: ClientDefinition;
  readonly tools: readonly ZedflowTool[];
  readonly tags: readonly string[];
  readonly createLogic: (config: TConfig) => TLogic;
}

const nonEmptyTextSchema = z.string().trim().min(1);

export const defineMachinePackage = <
  TConfig = undefined,
  TLogic extends AnyActorLogic = AnyActorLogic,
  TConfigInput = TConfig,
>(
  input: DefineMachinePackageInput<TConfig, TLogic, TConfigInput>,
): MachinePackageDefinition<TConfig, TLogic, TConfigInput> => {
  const id = parseWithSchema(machineIdSchema, input.id);
  const version = parseWithSchema(nonEmptyTextSchema, input.version ?? '0.0.0');
  const description = parseWithSchema(nonEmptyTextSchema, input.description);
  const tools = Object.freeze([...(input.tools ?? [])]);
  const tags = Object.freeze([...(input.tags ?? [])]);
  return Object.freeze({
    id,
    version,
    description,
    ...(input.config !== undefined ? { config: input.config } : {}),
    ...(input.client !== undefined ? { client: input.client } : {}),
    tools,
    tags,
    createLogic: input.createLogic,
  });
};
