/** Optional topology only. State metadata, guards, inputs and event payloads remain on the host. */
export interface MachineGraph {
  readonly initial?: string;
  readonly states: readonly {
    readonly id: string;
    readonly type: string;
    readonly events: readonly string[];
    readonly invokes: readonly string[];
  }[];
  readonly transitions: readonly {
    readonly source: string;
    readonly target: string;
    readonly event: string;
  }[];
  readonly truncated: boolean;
}

/** Current structural facts, not a reconstruction of past transitions. */
export interface RunStructure {
  readonly nodes: readonly string[];
  readonly tags: readonly string[];
  readonly children: readonly string[];
  readonly timerCount?: number;
  /** Usage attributed to this run only. Aggregate descendants only within the viewer's scope. */
  readonly selfUsage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly totalTokens: number;
    readonly costUsd: number;
  };
}
