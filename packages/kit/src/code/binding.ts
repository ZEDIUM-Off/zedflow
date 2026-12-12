import { createCodeCallActor, type CodeActor } from './actor.ts';
import type { CodeCallOptions } from './types.ts';

const settings = new WeakMap<object, CodeCallOptions>();

export const configureCodeCall = (options: CodeCallOptions = {}): CodeActor => {
  const actor = createCodeCallActor(options);
  settings.set(
    actor,
    Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)),
  );
  return actor;
};

/** Resolve machine-local modules and skills without ever placing live instances in a snapshot. */
export const bindCodeCall = (
  logic: object,
  service: CodeActor | undefined,
): CodeActor | undefined => {
  const local = settings.get(logic);
  if (!local) {
    return service;
  }
  const host = service ? settings.get(service) : undefined;
  if (service && !host) {
    return service;
  }
  return configureCodeCall({
    ...host,
    ...local,
    validateModel: (ref) => {
      host?.validateModel?.(ref);
      local.validateModel?.(ref);
    },
  });
};
