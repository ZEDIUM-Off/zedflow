export interface Deferred<Value> {
  readonly promise: Promise<Value>;
  readonly resolve: (value: Value) => void;
  readonly reject: (error: unknown) => void;
}

export const deferred = <Value>(): Deferred<Value> => {
  const callbacks = {
    resolve: (_value: Value): void => undefined,
    reject: (_error: unknown): void => undefined,
  };
  const promise = new Promise<Value>((resolve, reject) => {
    callbacks.resolve = resolve;
    callbacks.reject = reject;
  });
  void promise.catch(() => undefined);
  return { promise, resolve: callbacks.resolve, reject: callbacks.reject };
};
