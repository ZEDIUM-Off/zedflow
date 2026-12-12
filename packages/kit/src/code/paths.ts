import { z } from 'zod';

// Flat .ts inputs from older callers are aliases, never physical workspace roots.
const relative = /^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*$/;
const shared = /^(?:lib|machines|types)\/.+\.ts$/;
const test = /^tests\/.+\.test\.ts$/;
const asset = /^(?:data|artifacts)\/.+\.(?:txt|md|json|jsonl|toon|csv|tsv|yaml|yml|html|xml|svg)$/;
const script = /^scripts\/\d{3,}-[a-z][a-z0-9-]*\.ts$/;
const safe = z
  .string()
  .max(184)
  .regex(relative)
  .refine((name) => !name.includes('node_modules/') && !name.endsWith('.d.ts'));
export const assetPath = safe.regex(asset);
export const isAsset = (path: string): boolean => asset.test(path);
export const isScript = (path: string): boolean => script.test(path);
export const isTest = (path: string): boolean => test.test(path);
export const sourcePath = safe.refine(
  (name) =>
    shared.test(name) ||
    test.test(name) ||
    (!name.includes('/') && name.length <= 180 && name.endsWith('.ts')),
  'Use main.ts, lib/, machines/, types/ or tests/*.test.ts',
);
export const writable = z.union([sourcePath, assetPath]);
export const address = z.union([writable, safe.regex(script)]);
export const metadata =
  /^\.zf\/(?:(?:executions|diagnostics|traces)\/[1-9]\d{0,14}\.json|manifest\.(?:json|toon))$/;
export const readable = z.union([address, z.string().regex(metadata)]);
export const canonical = (name: string, entry: string): string => {
  if (name === 'main.ts') {
    return entry;
  }
  return name.includes('/') ? name : `lib/${name}`;
};
export const scriptPath = (serial: number, name = 'script'): string =>
  `scripts/${String(serial).padStart(3, '0')}-${name}.ts`;
