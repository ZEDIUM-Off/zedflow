import { machineIdSchema, parseWithSchema } from '@zf/config';
import {
  renderAgentMachine,
  renderAgentMachineIndex,
  renderAgentMachineTest,
} from './agent-machine.ts';
import {
  renderBasicWorkflowIndex,
  renderBasicWorkflowMachine,
  renderBasicWorkflowTest,
  type TemplateRenderContext,
} from './basic-workflow.ts';
import {
  renderClassifierRouterIndex,
  renderClassifierRouterMachine,
  renderClassifierRouterTest,
} from './classifier-router.ts';

export type MachineTemplateKind = 'basic-workflow' | 'agent-machine' | 'classifier-router';

export interface MachineTemplateOptions {
  readonly id: string;
  readonly description?: string;
  readonly version?: string;
  readonly packageName?: string;
}

export interface RenderedTemplate {
  readonly kind: MachineTemplateKind;
  readonly id: string;
  readonly files: Readonly<Record<string, string>>;
}

const renderPackageJson = (ctx: TemplateRenderContext): string =>
  `${JSON.stringify(
    {
      name: ctx.packageName,
      version: ctx.version,
      private: true,
      type: 'module',
      exports: { '.': './src/index.ts' },
      zedflow: { machines: ['.'] },
      dependencies: {
        '@zf/kit': 'workspace:*',
        xstate: '6.0.0-beta.11',
      },
    },
    null,
    2,
  )}\n`;

const renderManifestJson = (ctx: TemplateRenderContext): string =>
  `${JSON.stringify(
    {
      id: ctx.id,
      version: ctx.version,
      entry: './src/index.ts',
      description: ctx.description,
    },
    null,
    2,
  )}\n`;

const renderSourceFiles = (
  kind: MachineTemplateKind,
  ctx: TemplateRenderContext,
): Readonly<Record<string, string>> => {
  if (kind === 'basic-workflow') {
    return {
      'src/machine.ts': renderBasicWorkflowMachine(ctx),
      'src/index.ts': renderBasicWorkflowIndex(ctx),
      'tests/machine.test.ts': renderBasicWorkflowTest(ctx),
    };
  }
  if (kind === 'agent-machine') {
    return {
      'src/machine.ts': renderAgentMachine(ctx),
      'src/index.ts': renderAgentMachineIndex(ctx),
      'tests/machine.test.ts': renderAgentMachineTest(ctx),
    };
  }
  return {
    'src/machine.ts': renderClassifierRouterMachine(ctx),
    'src/index.ts': renderClassifierRouterIndex(ctx),
    'tests/machine.test.ts': renderClassifierRouterTest(ctx),
  };
};

export const renderMachineTemplate = (
  kind: MachineTemplateKind,
  options: MachineTemplateOptions,
): RenderedTemplate => {
  const id = parseWithSchema(machineIdSchema, options.id);
  const ctx: TemplateRenderContext = {
    id,
    version: options.version ?? '0.1.0',
    description: options.description ?? `Zedflow ${kind} machine (${id})`,
    packageName: options.packageName ?? `@zf/machine-${id}`,
  };
  return {
    kind,
    id,
    files: {
      'package.json': renderPackageJson(ctx),
      'machine.zf.json': renderManifestJson(ctx),
      ...renderSourceFiles(kind, ctx),
    },
  };
};
