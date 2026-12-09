import type { ToolMemoFn, ToolRunContext } from './define-tool.ts';

export const createToolRunContext = (toolCallId: string, signal?: AbortSignal): ToolRunContext => {
  const values = new Map<string, unknown>();
  const memo: ToolMemoFn = async <T>(
    key: string,
    value: T | (() => T | Promise<T>),
  ): Promise<T> => {
    if (!values.has(key)) {
      values.set(
        key,
        typeof value === 'function' ? await (value as () => T | Promise<T>)() : value,
      );
    }
    return values.get(key) as T;
  };
  return {
    toolCallId,
    idempotencyKey: toolCallId,
    memo,
    output: () => {},
    ...(signal === undefined ? {} : { signal }),
  };
};
