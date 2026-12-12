/** Remote text must never become terminal instructions, including C1 and bidi controls. */
export const safeText = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex -- This boundary deliberately removes terminal controls.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replaceAll('\t', '    ')
    .slice(0, 65_536);

export const jsonText = (value: unknown): string => {
  try {
    return safeText(JSON.stringify(value, null, 2) ?? String(value));
  } catch {
    return '[unserializable public value]';
  }
};

export const errorText = (error: unknown): string =>
  safeText(error instanceof Error ? error.message : String(error));
