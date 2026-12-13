import type { ClientDefinition, Page, PublicEvent, RunQuery } from '@zf/client';
import type { CliFlags } from '../args/parser.ts';

export type HostEventGuard = (snapshot: unknown, event: PublicEvent) => boolean | Promise<boolean>;

/** Internal CLI host definition allowing async queries and optional per-event guards. */
export interface HostClientDefinition extends Omit<ClientDefinition, 'query'> {
  readonly query?: (snapshot: unknown, query: RunQuery) => Page<unknown> | Promise<Page<unknown>>;
  readonly eventGuards?: Readonly<Record<string, HostEventGuard>>;
}

export const eventGuardFor = (
  definition: HostClientDefinition,
  eventType: string,
): HostEventGuard | undefined => {
  const guards = definition.eventGuards;
  const guard = guards && Object.hasOwn(guards, eventType) ? guards[eventType] : undefined;
  return typeof guard === 'function' ? guard : undefined;
};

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
