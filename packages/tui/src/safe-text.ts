/** Remote text must never become terminal instructions, including C1 and bidi controls. */
export const safeText = (text: string): string =>
  text
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, (char) => (char === '\n' || char === '\t' ? char : ''))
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
