import type { AnyActorLogic, AnyStateMachine, EventObject } from 'xstate';
import { parseCliArgs, type ParsedCliArgs } from '../args/parser.ts';
import { type DiscoveredMachine, MachineCatalog } from '../discovery/catalog.ts';
import {
  type GraphRenderFormat,
  MachineGraphAnalyzer,
  type MachineSimulationResult,
} from '../graph/xstate-graph.ts';
import { instantiateMachine } from './machine-config.ts';
import { ConfigDocumentStore } from './config-store.ts';
import type { CliContext } from './context.ts';

const VALID_FORMATS: readonly GraphRenderFormat[] = ['mermaid', 'dot', 'json'];

const SIMULATION_FALLBACK_INPUT: Readonly<Record<string, unknown>> = {
  prompt: 'simulate',
  modelRef: 'simulation/model',
  model: { provider: 'simulation', id: 'model' },
  messages: [],
};

const isStateMachine = (logic: AnyActorLogic): logic is AnyStateMachine =>
  typeof logic === 'object' && logic !== null && 'root' in logic && 'id' in logic;

const parseGraphFormat = (raw: string | undefined): GraphRenderFormat => {
  const value = raw ?? 'mermaid';
  const match = VALID_FORMATS.find((entry) => entry === value);
  if (match === undefined) {
    throw new Error(`Invalid format "${value}": expected one of ${VALID_FORMATS.join(', ')}`);
  }
  return match;
};

const parseEventFlag = (raw: string | undefined): readonly EventObject[] => {
  if (raw === undefined) {
    return [];
  }
  const parsed: unknown = JSON.parse(raw);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  for (const item of items) {
    const invalid =
      typeof item !== 'object' ||
      item === null ||
      typeof (item as { type?: unknown }).type !== 'string';
    if (invalid) {
      throw new Error('Each --event JSON item must be an object with a string "type" field');
    }
  }
  return items as readonly EventObject[];
};

const formatMachineList = (machines: readonly DiscoveredMachine[]): string =>
  machines.length === 0
    ? 'No machines discovered.'
    : machines.map((m) => `${m.id}  v${m.version}  [${m.scope}]  ${m.description}`).join('\n');

const simulateWithFallback = (
  analyzer: MachineGraphAnalyzer,
  machine: AnyStateMachine,
  events: readonly EventObject[],
  rawConfig: string | undefined,
): MachineSimulationResult => {
  if (rawConfig !== undefined) {
    return analyzer.simulate(machine, events, JSON.parse(rawConfig) as unknown);
  }
  try {
    return analyzer.simulate(machine, events, undefined);
  } catch {
    return analyzer.simulate(machine, events, SIMULATION_FALLBACK_INPUT);
  }
};

export class MachinesCommand {
  readonly #analyzer = new MachineGraphAnalyzer();

  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    switch (action) {
      case 'list':
        return this.#list(ctx);
      case 'info':
        return this.#info(ctx, parsed);
      case 'validate':
        return this.#validate(ctx, parsed);
      case 'graph':
        return this.#graph(ctx, parsed);
      case 'simulate':
        return this.#simulate(ctx, parsed);
      default:
        ctx.presenter.error(
          'Usage: zf machines <list|info <id>|validate <id>|graph <id>|simulate <id>>',
        );
        return 1;
    }
  }

  async #list(ctx: CliContext): Promise<number> {
    const catalog = new MachineCatalog(ctx.paths);
    const machines = await catalog.list();
    const summaries = machines.map(({ logic: _logic, machinePackage: _pkg, ...rest }) => rest);
    ctx.presenter.data({ machines: summaries }, formatMachineList(machines));
    return 0;
  }

  async #info(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const entry = await this.#requireMachine(ctx, parsed.subargs[1], 'info');
    if (entry === undefined) {
      return 1;
    }
    const { logic: _logic, machinePackage: _pkg, ...summary } = entry;
    ctx.presenter.data(
      summary,
      `${entry.id} v${entry.version} [${entry.scope}]\n${entry.description}\nSource: ${entry.source}`,
    );
    return 0;
  }

  async #validate(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const entry = await this.#requireMachine(ctx, parsed.subargs[1], 'validate');
    if (entry === undefined) {
      return 1;
    }
    const machine = await this.#loadStateMachine(ctx, entry);
    const analysis = this.#analyzer.analyze(machine);
    const valid = analysis.issues.length === 0;
    ctx.presenter.data(
      { id: entry.id, scope: entry.scope, valid, analysis },
      `${entry.id}: ${valid ? 'valid' : 'invalid'} (${String(analysis.nodeCount)} states, ${String(analysis.edgeCount)} transitions, ${String(analysis.issues.length)} issues)`,
    );
    return valid ? 0 : 1;
  }

  async #graph(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const entry = await this.#requireMachine(ctx, parsed.subargs[1], 'graph');
    if (entry === undefined) {
      return 1;
    }
    const machine = await this.#loadStateMachine(ctx, entry);
    const format = parseGraphFormat(parsed.flags.format);
    const options =
      parsed.flags.maxStates !== undefined ? { maxStates: parsed.flags.maxStates } : {};
    const rendered = this.#analyzer.render(machine, format, options);
    if (ctx.presenter.isJson) {
      ctx.presenter.data({ id: entry.id, format, graph: rendered });
      return 0;
    }
    ctx.presenter.text(rendered);
    return 0;
  }

  async #simulate(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const entry = await this.#requireMachine(ctx, parsed.subargs[1], 'simulate');
    if (entry === undefined) {
      return 1;
    }
    const machine = await this.#loadStateMachine(ctx, entry);
    const events = parseEventFlag(parsed.flags.event);
    const simulation = simulateWithFallback(this.#analyzer, machine, events, parsed.flags.config);
    const summary = `${simulation.id}: ${JSON.stringify(simulation.initial)} -> ${JSON.stringify(simulation.finalValue)} (${simulation.finalStatus}, ${String(simulation.steps.length)} steps)`;
    ctx.presenter.data(simulation, summary);
    return 0;
  }

  async #requireMachine(
    ctx: CliContext,
    id: string | undefined,
    verb: string,
  ): Promise<DiscoveredMachine | undefined> {
    if (id === undefined || id.length === 0) {
      ctx.presenter.error(`Usage: zf machines ${verb} <id>`);
      return undefined;
    }
    const entry = await new MachineCatalog(ctx.paths).get(id);
    if (entry === undefined) {
      throw new Error(`Machine "${id}" not found`);
    }
    return entry;
  }

  async #loadStateMachine(ctx: CliContext, entry: DiscoveredMachine): Promise<AnyStateMachine> {
    const { value } = await new ConfigDocumentStore().resolveEntry(
      ctx,
      parseCliArgs(['machines']),
      entry,
    );
    const logic = instantiateMachine(entry, value);
    if (!isStateMachine(logic)) {
      throw new Error(`Machine "${entry.id}" does not export an XState state machine`);
    }
    return logic;
  }
}
