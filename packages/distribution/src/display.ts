import { z } from 'zod';

const row = z.object({ id: z.string(), channel: z.string(), active: z.boolean() });
export const display = (result: unknown): string => {
  if (typeof result === 'string') {
    return result;
  }
  if (Array.isArray(result)) {
    const entries = row.array().parse(result);
    if (entries.length === 0) {
      return 'No matching distributions.';
    }
    return entries
      .map((item) => `${item.active ? '*' : ' '} ${item.id.padEnd(24)} ${item.channel}`)
      .join('\n');
  }
  const fields = z.record(z.string(), z.union([z.string(), z.boolean()])).parse(result);
  return Object.entries(fields)
    .map(([name, value]) => `${name.padEnd(13)} ${value}`)
    .join('\n');
};
