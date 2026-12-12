import { configureCodeCall, type CodeActor, type CodeCallOptions } from '../code/index.ts';
import type { AsyncActorLogic } from 'xstate';
import {
  type ClassifyCaller,
  createClassifyCallActor,
  ModelClassifyCaller,
} from '../actors/classify-call.ts';
import { createImageCallActor, type ImageCaller } from '../actors/image-call.ts';
import {
  createModelCallActor,
  type ModelCallActorEvent,
  type ModelCaller,
} from '../actors/model-call.ts';
import {
  createToolCallActor,
  type ToolCallActorEvent,
  type ToolExecutor,
} from '../actors/tool-call.ts';
import type {
  ClassifyCallInput,
  ClassifyCallResult,
  ImageCallInput,
  ImageCallResult,
  KitActorKind,
  ModelCallDelta,
  ModelCallInput,
  ModelCallResult,
  ToolCallInput,
  ToolCallResult,
} from '../actors/types.ts';

interface KitActorEntries {
  readonly codeCall: CodeActor;
  readonly modelCall: AsyncActorLogic<ModelCallResult, ModelCallInput, ModelCallActorEvent>;
  readonly classifyCall: AsyncActorLogic<ClassifyCallResult, ClassifyCallInput>;
  readonly imageCall: AsyncActorLogic<ImageCallResult, ImageCallInput>;
  readonly toolCall: AsyncActorLogic<ToolCallResult, ToolCallInput, ToolCallActorEvent>;
}

export type KitActors = {
  readonly [K in KitActorKind]: KitActorEntries[K];
};

export interface CreateKitActorsInput {
  readonly code?: CodeCallOptions;
  readonly modelCaller: ModelCaller;
  readonly classifyCaller?: ClassifyCaller;
  readonly imageCaller?: ImageCaller;
  readonly toolExecutor?: ToolExecutor;
  readonly onModelDelta?: (delta: ModelCallDelta) => void;
}

const createUnconfiguredImageCaller = (): ImageCaller => ({
  call: async (): Promise<ImageCallResult> => {
    throw new Error('Image caller was not configured in createKitActors()');
  },
});

export const createKitActors = (input: CreateKitActorsInput): KitActors => {
  const modelOptions = input.onModelDelta !== undefined ? { onDelta: input.onModelDelta } : {};
  const classifyCaller = input.classifyCaller ?? new ModelClassifyCaller(input.modelCaller);
  const imageCaller = input.imageCaller ?? createUnconfiguredImageCaller();
  const actors = {
    modelCall: createModelCallActor(input.modelCaller, modelOptions),
    classifyCall: createClassifyCallActor(classifyCaller),
    imageCall: createImageCallActor(imageCaller),
  };
  return {
    ...actors,
    codeCall: configureCodeCall({
      actors,
      ...(input.toolExecutor
        ? { toolExecutor: input.toolExecutor, tools: input.toolExecutor.tools ?? [] }
        : {}),
      ...input.code,
    }),
    toolCall: createToolCallActor(
      input.toolExecutor ?? {
        execute: async () => {
          throw new Error('Tool executor was not configured in createKitActors()');
        },
      },
    ),
  };
};
