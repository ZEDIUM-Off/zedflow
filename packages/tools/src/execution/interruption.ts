import type { CodemodeErrorKind, CodemodeResult } from '@earendil-works/pi-codemode';

export const failureResult = (kind: CodemodeErrorKind, message: string): CodemodeResult => ({
  ok: false,
  error: { kind, message: message.slice(0, 1024) },
  output: [],
  calls: [],
});

export class RunInterrupted extends Error {
  public readonly result: CodemodeResult;

  public constructor(kind: CodemodeErrorKind, message: string) {
    super(message);
    this.result = failureResult(kind, message);
  }
}
