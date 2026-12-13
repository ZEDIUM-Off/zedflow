/** Choose the next model in cycle order, matching Pi when the current model is absent. */
export const nextModelChoice = (
  items: readonly string[],
  current: string,
  direction: number,
): string | undefined => {
  const unique = [...new Set(items)];
  if (unique.length === 0) {
    return undefined;
  }
  const index = unique.indexOf(current);
  if (index < 0) {
    return direction >= 0 ? unique[0] : unique[unique.length - 1];
  }
  if (unique.length === 1) {
    return undefined;
  }
  const step = direction >= 0 ? 1 : -1;
  return unique[(index + step + unique.length) % unique.length];
};
