export interface CheckpointBackend {
  readonly kind: 'fs' | 'memory';
}
