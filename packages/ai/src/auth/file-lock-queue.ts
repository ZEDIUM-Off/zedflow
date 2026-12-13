const lockTails = new Map<string, Promise<void>>();

const waitForTurn = async (
  previous: Promise<void>,
  signal: AbortSignal | undefined,
): Promise<void> => {
  if (signal === undefined) {
    await previous;
    return;
  }
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      reject(signal.reason ?? new Error('File lock wait aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void previous.then(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
  });
  signal.throwIfAborted();
};

/** Serialize in-process file-lock acquisitions per path so long refreshes do not trip retry limits. */
export const serializeFileLock = async <T>(
  filePath: string,
  work: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  signal?.throwIfAborted();
  const previous = lockTails.get(filePath);
  let release: (() => void) | undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const nextTail = (previous ?? Promise.resolve()).then(() => current);
  lockTails.set(filePath, nextTail);
  void nextTail.then(() => {
    if (lockTails.get(filePath) === nextTail) {
      lockTails.delete(filePath);
    }
  });
  try {
    if (previous !== undefined) {
      await waitForTurn(previous, signal);
    }
    return await work();
  } finally {
    release?.();
  }
};
