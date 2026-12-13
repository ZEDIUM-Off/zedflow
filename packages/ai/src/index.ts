export * from '@earendil-works/pi-ai';
export { createModels, getModelType, isModelType } from '@earendil-works/pi-ai';
export { AuthFileStorage } from './auth/auth-storage.ts';
export type { AuthFileStorageOptions } from './auth/auth-storage.ts';
export { createHostAuthContext } from './auth/host-auth-context.ts';
export { formatAuthKey, parseAuthKey } from './auth/credential-key.ts';
export type { AuthKeyTarget, ParsedAuthKey } from './auth/credential-key.ts';
export { LayeredCredentialStore } from './auth/layered-store.ts';
export type {
  AuthScope,
  CredentialStatusEntry,
  LayeredCredentialStoreOptions,
  ResolvedCredential,
} from './auth/layered-store.ts';
export { AuthValueResolver } from './auth/value-resolver.ts';
export type {
  AuthValueKind,
  AuthValueResolverOptions,
  CommandRunner,
} from './auth/value-resolver.ts';
export { RegistryModelAvailability } from './models/availability.ts';
export type {
  AvailableModel,
  ModelAvailability,
  ModelAvailabilityOptions,
} from './models/availability.ts';
export {
  inferModelCapabilities,
  supportsCapability,
  supportsImageInput,
} from './models/capabilities.ts';
export type { ModelCapability } from './models/capabilities.ts';
export { buildCustomProvider, mergeProviderConfig } from './models/custom-provider.ts';
export { parseModelsConfig } from './models/models-config.ts';
export type {
  CustomModelCost,
  CustomModelEntry,
  CustomProviderConfig,
  ModelsFileConfig,
} from './models/models-config.ts';
export { ModelRegistry } from './models/registry.ts';
export type { ModelListFilter, ModelReference, ModelRegistryOptions } from './models/registry.ts';
export { CredentialBarrier } from './pi/credential-barrier.ts';
export type { SealedSecret, SealedSecretInput } from './pi/credential-barrier.ts';
export { classifyProviderError, scrubErrorMessage } from './pi/diagnostics.ts';
export type { ProviderDiagnostic, ProviderErrorKind } from './pi/diagnostics.ts';
export {
  RegistryModelCatalog,
  modelReferenceKey,
  isModelEnabled,
  intersectModelCatalogs,
} from './models/catalog.ts';
export type { CatalogModel, CatalogProvider, ModelCatalog } from './models/catalog.ts';
