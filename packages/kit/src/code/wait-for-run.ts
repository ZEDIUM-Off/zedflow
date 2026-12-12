import type { RunTarget, RunStatus, RunView, Unsubscribe, ZedflowClient } from '@zf/client';

/** A short-lived VM cannot own a live host subscription past its call. */
export const waitForRun = (
  client: ZedflowClient,
  target: RunTarget,
  input: { status: RunStatus; timeoutMs: number },
  signal: AbortSignal,
): Promise<RunView> => {
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(input.timeoutMs)]);
  let subscription: Promise<Unsubscribe> | undefined;
  const cleanup = new AbortController();
  const result = new Promise<RunView>((resolve, reject) => {
    lifetime.throwIfAborted();
    const fail = (): void => reject(new Error('Observation ended before the requested status'));
    lifetime.addEventListener('abort', fail, { once: true, signal: cleanup.signal });
    subscription = client.subscribe(target, (update) => {
      if (update.type === 'gap') {
        fail();
      }
      if (update.type === 'snapshot' && update.view.status === input.status) {
        resolve(update.view);
      }
    });
    void subscription.catch(fail);
  });
  return result.finally(() => {
    cleanup.abort();
    void subscription?.then((release) => release()).catch(() => {});
  });
};
