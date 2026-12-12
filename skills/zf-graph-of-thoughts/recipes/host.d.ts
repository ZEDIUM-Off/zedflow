// Editor types for the linked examples. The VM supplies the configured declarations instead.
declare module 'zf:kit' {
  import type { ModelCallInput, ModelCallResult } from '@zf/kit';
  export const modelCall: (input: ModelCallInput) => Promise<ModelCallResult>;
}
