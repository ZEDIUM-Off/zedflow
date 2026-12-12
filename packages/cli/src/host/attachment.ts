import type { RunUpdate, RunView } from '@zf/client';

interface Pending {
  readonly push: (update: RunUpdate) => void;
  readonly open: (initial: RunView) => void;
}

/** Bridge initial asynchronous reads without reordering updates or retaining an unbounded stream. */
export const pendingAttachment = (receive: Pending['push']): Pending => {
  const pending: RunUpdate[] = [];
  let dropped = 0;
  let ready = false;
  return {
    push: (update) => {
      if (ready) {
        receive(update);
      } else if (pending.length < 32) {
        pending.push(update);
      } else {
        dropped++;
      }
    },
    open: (view) => {
      receive({ type: 'snapshot', view });
      for (const update of pending) {
        if (update.type !== 'snapshot' || update.view.version > view.version) {
          receive(update);
        }
      }
      pending.length = 0;
      ready = true;
      if (dropped) {
        receive({ type: 'gap', dropped });
      }
    },
  };
};
