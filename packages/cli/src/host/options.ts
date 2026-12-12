import type { ClientDefinition } from '@zf/client';
import type { CliFlags } from '../args/parser.ts';

export interface ProjectHostOptions {
  readonly projectId: string;
  readonly flags: CliFlags;
  readonly definitions?: Readonly<Record<string, ClientDefinition>>;
  readonly machineId?: string;
  readonly rootRunId?: string;
}
