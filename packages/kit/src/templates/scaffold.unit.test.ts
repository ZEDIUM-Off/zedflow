import { parseMachineManifest } from '@zf/config';
import { describe, expect, test } from 'vite-plus/test';
import { type MachineTemplateKind, renderMachineTemplate } from './scaffold.ts';

describe('renderMachineTemplate', () => {
  test('generates complete valid file maps for all three scaffold template kinds', () => {
    const kinds: readonly MachineTemplateKind[] = [
      'basic-workflow',
      'agent-machine',
      'classifier-router',
    ];
    for (const kind of kinds) {
      const rendered = renderMachineTemplate(kind, { id: `demo-${kind}` });
      expect(Object.keys(rendered.files).sort()).toEqual([
        'machine.zf.json',
        'package.json',
        'src/index.ts',
        'src/machine.ts',
        'tests/machine.test.ts',
      ]);
      const manifestRaw = rendered.files['machine.zf.json'];
      expect(manifestRaw).toBeDefined();
      const manifest = parseMachineManifest(JSON.parse(manifestRaw ?? '{}'));
      expect(manifest.id).toBe(`demo-${kind}`);
      expect(manifest.entry).toBe('./src/index.ts');
      const pkgRaw = rendered.files['package.json'];
      expect(pkgRaw).toBeDefined();
      const pkg = JSON.parse(pkgRaw ?? '{}') as { zedflow?: { machines?: string[] } };
      expect(pkg.zedflow).toEqual({ machines: ['.'] });
    }
  });

  test('rejects invalid machine ids via machineIdSchema', () => {
    expect(() => renderMachineTemplate('basic-workflow', { id: 'Bad_Id' })).toThrow(
      /lowercase ASCII/,
    );
  });
});
