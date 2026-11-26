import { type AnyModel, getModelType } from '@earendil-works/pi-ai';

export type ModelCapability = 'chat' | 'classify' | 'image';

export const inferModelCapabilities = (model: AnyModel): readonly ModelCapability[] => {
  const modelType = getModelType(model);
  if (modelType === 'image') {
    return ['image'];
  }
  if (modelType === 'classifier') {
    return ['classify'];
  }
  return ['chat'];
};

export const supportsCapability = (model: AnyModel, capability: ModelCapability): boolean =>
  inferModelCapabilities(model).includes(capability);

export const supportsImageInput = (model: AnyModel): boolean => model.input.includes('image');
