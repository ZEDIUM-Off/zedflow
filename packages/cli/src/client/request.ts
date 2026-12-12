import { randomUUID } from 'node:crypto';
import type { RunInfo, RunTarget, ZedflowClient } from '@zf/client';
import type { ParsedCliArgs } from '../args/parser.ts';

import { inputFor, eventFor, required, page, statuses } from './request-data.ts';

export const launch = async (
  client: ZedflowClient,
  parsed: ParsedCliArgs,
  defaultMachine?: string,
): Promise<RunInfo> => {
  const { flags } = parsed;
  const projectId = flags.project ?? 'project';
  if (flags.resume !== undefined) {
    if (!client.resume) {
      throw new Error('Resume is unavailable');
    }
    return client.resume({ projectId, runId: flags.resume });
  }
  if (!client.start) {
    throw new Error('Start is unavailable');
  }
  const machineId = required(parsed.subargs[0] ?? defaultMachine, 'machine id');
  const input = inputFor(flags.input);
  return client.start({
    projectId,
    machineId,
    requestId: flags.requestId ?? randomUUID(),
    input: { ...input, ...(flags.prompt !== undefined ? { prompt: flags.prompt } : {}) },
  });
};

const operation = <T>(fn: T | undefined): T => {
  if (!fn) {
    throw new Error('Unavailable run operation');
  }
  return fn;
};

const interaction = async (
  client: ZedflowClient,
  target: RunTarget,
  parsed: ParsedCliArgs,
): Promise<unknown> => {
  const {
    flags,
    subargs: [action, , queryName],
  } = parsed;
  if (action === 'inspect' || action === 'read') {
    return client.read(target);
  }
  if (action === 'query') {
    const name = required(queryName, 'query name');
    return operation(client.query).call(client, {
      ...target,
      name,
      args: inputFor(flags.input),
      ...page(flags),
    });
  }
  if (action === 'send') {
    const requestId = flags.requestId ?? randomUUID();
    return operation(client.send).call(client, { ...target, event: eventFor(flags), requestId });
  }
  if (action === 'check') {
    return operation(client.check).call(client, { ...target, event: eventFor(flags) });
  }
  throw new Error('Unavailable run operation');
};

const machines = async (
  client: ZedflowClient,
  projectId: string,
  parsed: ParsedCliArgs,
): Promise<unknown> => {
  const [action, id] = parsed.subargs;
  const machines = await client.machines({ projectId });
  if (action === 'list') {
    return { machines };
  }
  const machine = machines.find((m) => m.id === id);
  if (action === 'info' && machine) {
    return machine;
  }
  throw new Error('Unknown machine or unavailable operation');
};

/** A connected request cannot fall back to local configuration, paths, or credentials. */
export const clientRequest = async (
  client: ZedflowClient,
  parsed: ParsedCliArgs,
): Promise<unknown> => {
  const {
    command,
    subargs: [action],
    flags,
  } = parsed;
  const projectId = flags.project ?? 'project';
  if (command === 'projects' && action === 'list') {
    return { projects: await client.projects() };
  }
  if (command === 'machines') {
    return machines(client, projectId, parsed);
  }
  if (command === 'run') {
    return launch(client, parsed);
  }
  if (command !== 'runs') {
    throw new Error('Unavailable client operation');
  }
  return runs(client, projectId, parsed);
};

const runs = async (
  client: ZedflowClient,
  projectId: string,
  parsed: ParsedCliArgs,
): Promise<unknown> => {
  const {
    subargs: [action, runId],
    flags,
  } = parsed;
  if (action === 'list') {
    return client.runs({
      projectId,
      ...page(flags),
      ...(flags.machine ? { machineId: flags.machine } : {}),
      ...(flags.status ? { status: statuses.parse(flags.status) } : {}),
    });
  }
  return interaction(client, { projectId, runId: required(runId, 'run id') }, parsed);
};
