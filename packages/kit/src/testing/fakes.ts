import type { CodeCallOptions } from '../code/index.ts';
import type { ZedflowTool } from '@zf/tools';
import type { ModelCallDelta } from '../actors/types.ts';
import { createKitActors, type KitActors } from '../paradigm/kit-services.ts';
import { ScriptedClassifyCaller, type ScriptedClassifyStep } from './scripted-classify-caller.ts';
import { ScriptedImageCaller, type ScriptedImageStep } from './scripted-image-caller.ts';
import { ScriptedModelCaller, type ScriptedModelStep } from './scripted-model-caller.ts';
import { ScriptedToolExecutor, type ScriptedToolHandler } from './scripted-tool-executor.ts';

export { ScriptedClassifyCaller } from './scripted-classify-caller.ts';
export type { ScriptedClassifyResponse, ScriptedClassifyStep } from './scripted-classify-caller.ts';
export { ScriptedImageCaller } from './scripted-image-caller.ts';
export type { ScriptedImageResponse, ScriptedImageStep } from './scripted-image-caller.ts';
export { ScriptedModelCaller } from './scripted-model-caller.ts';
export type { ScriptedModelResponse, ScriptedModelStep } from './scripted-model-caller.ts';
export { ScriptedToolExecutor } from './scripted-tool-executor.ts';
export type { ScriptedToolHandler, ScriptedToolOutcome } from './scripted-tool-executor.ts';

export interface FakeKitActorsOptions {
  readonly code?: CodeCallOptions;
  readonly tools?: readonly ZedflowTool[];
  readonly modelResponses?: readonly ScriptedModelStep[];
  readonly classifyResponses?: readonly ScriptedClassifyStep[];
  readonly imageResponses?: readonly ScriptedImageStep[];
  readonly toolHandlers?: Readonly<Record<string, ScriptedToolHandler>>;
  readonly onModelDelta?: (delta: ModelCallDelta) => void;
}

export interface FakeKitActorsResult {
  readonly actors: KitActors;
  readonly modelCaller: ScriptedModelCaller;
  readonly classifyCaller: ScriptedClassifyCaller;
  readonly imageCaller: ScriptedImageCaller;
  readonly toolExecutor: ScriptedToolExecutor;
}

export const createFakeKitActors = (options: FakeKitActorsOptions = {}): FakeKitActorsResult => {
  const modelCaller = new ScriptedModelCaller(options.modelResponses ?? []);
  const classifyCaller = new ScriptedClassifyCaller(options.classifyResponses ?? []);
  const imageCaller = new ScriptedImageCaller(options.imageResponses ?? []);
  const tools = options.tools ?? [];
  const toolExecutor = new ScriptedToolExecutor(options.toolHandlers ?? {}, tools);
  const actors = createKitActors({
    modelCaller,
    classifyCaller,
    imageCaller,
    toolExecutor,
    code: { tools, ...options.code },
    ...(options.onModelDelta !== undefined ? { onModelDelta: options.onModelDelta } : {}),
  });
  return { actors, modelCaller, classifyCaller, imageCaller, toolExecutor };
};
