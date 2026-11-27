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
  readonly modelCall: AsyncActorLogic<ModelCallResult, ModelCallInput, ModelCallActorEvent>;
  readonly classifyCall: AsyncActorLogic<ClassifyCallResult, ClassifyCallInput>;
  readonly imageCall: AsyncActorLogic<ImageCallResult, ImageCallInput>;
  readonly toolCall: AsyncActorLogic<ToolCallResult, ToolCallInput, ToolCallActorEvent>;
}

export type KitActors = {
  readonly [K in KitActorKind]: KitActorEntries[K];
};

export interface CreateKitActorsInput {
  readonly modelCaller: ModelCaller;
  readonly classifyCaller?: ClassifyCaller;
  readonly imageCaller?: ImageCaller;
  readonly toolExecutor: ToolExecutor;
  readonly onModelDelta?: (delta: ModelCallDelta) => void;
}

const createUnconfiguredImageCaller = (): ImageCaller => ({
  call: async (): Promise<ImageCallResult> => {
    throw new Error('Image caller was not configured in createKitActors()');
  },
});

const createMissingActorError = (actorName: string): Promise<never> =>
  Promise.reject(
    new Error(`Kit actor "${actorName}" must be provided via machine.provide({ actors })`),
  );

export const createKitActors = (input: CreateKitActorsInput): KitActors => {
  const modelOptions = input.onModelDelta !== undefined ? { onDelta: input.onModelDelta } : {};
  const classifyCaller = input.classifyCaller ?? new ModelClassifyCaller(input.modelCaller);
  const imageCaller = input.imageCaller ?? createUnconfiguredImageCaller();
  return {
    modelCall: createModelCallActor(input.modelCaller, modelOptions),
    classifyCall: createClassifyCallActor(classifyCaller),
    imageCall: createImageCallActor(imageCaller),
    toolCall: createToolCallActor(input.toolExecutor),
  };
};

export const createKitActorPlaceholders = (): KitActors => ({
  modelCall: createModelCallActor({
    call: () => createMissingActorError('modelCall'),
  }),
  classifyCall: createClassifyCallActor({
    classify: () => createMissingActorError('classifyCall'),
  }),
  imageCall: createImageCallActor({
    call: () => createMissingActorError('imageCall'),
  }),
  toolCall: createToolCallActor({
    execute: () => createMissingActorError('toolCall'),
  }),
});
