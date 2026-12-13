import type { ClientDefinition, Page, PublicEvent, RunQuery } from '@zf/client';
import type { CliFlags } from '../args/parser.ts';

/** Internal CLI host definition allowing async queries and an optional async event guard. */
export interface HostClientDefinition extends Omit<ClientDefinition, 'query'> {
  readonly query?: (snapshot: unknown, query: RunQuery) => Page<unknown> | Promise<Page<unknown>>;
  readonly allowEvent?: (snapshot: unknown, event: PublicEvent) => boolean | Promise<boolean>;
}

export interface ProjectHostOptions {
  readonly projectId: string;
  readonly flags: CliFlags;
  readonly definitions?: Readonly<Record<string, ClientDefinition>>;
  readonly machineId?: string;
  readonly rootRunId?: string;
}

export interface HostRuntimeOptions extends Omit<ProjectHostOptions, 'definitions'> {
  readonly definitions?: Readonly<Record<string, HostClientDefinition>>;
}
