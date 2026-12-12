import { assertJsonSerializable } from '../actors/types.ts';

export type ClientValue<T> = T extends object
  ? { readonly [Key in keyof T]: ClientValue<T[Key]> }
  : T;

const freeze = (value: unknown): void => {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  for (const child of Object.values(value)) {
    freeze(child);
  }
  Object.freeze(value);
};

/** Detach projections from native snapshots and reject services, handles and cycles. */
export const clientValue = <T>(value: T): ClientValue<T> => {
  assertJsonSerializable(value, 'client');
  const copy = structuredClone(value) as ClientValue<T>;
  freeze(copy);
  return copy;
};
