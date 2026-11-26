import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { extractMachineGraph } from './extract.ts';
import { renderMachineDot, renderMachineMermaid } from './renderers.ts';

describe('graph renderers', () => {
  test('renders valid Mermaid stateDiagram-v2 and Graphviz DOT output', () => {
    const machine = createMachine({
      id: 'approval',
      initial: 'draft',
      states: {
        draft: { on: { SUBMIT: { target: 'approved' } } },
        approved: { type: 'final' },
      },
    });

    const extracted = extractMachineGraph(machine, 32);
    const mermaid = renderMachineMermaid(extracted);
    expect(mermaid).toContain('stateDiagram-v2');
    expect(mermaid).toContain('[*] --> draft');
    expect(mermaid).toContain('draft --> approved : SUBMIT');
    expect(mermaid).toContain('approved --> [*]');

    const dot = renderMachineDot(extracted);
    expect(dot).toContain('digraph "approval"');
    expect(dot).toContain('"draft" [shape=box]');
    expect(dot).toContain('"approved" [shape=doublecircle]');
    expect(dot).toContain('"draft" -> "approved" [label="SUBMIT"]');
  });
});
