export { parseCliArgs } from './args/parser.ts';
export type { CliFlags, ParsedCliArgs } from './args/parser.ts';
export { Command } from './command.ts';
export type { CommandOptions, CommandWriter } from './command.ts';
export { AuthCommand } from './commands/auth.ts';
export { ConfigCommand } from './commands/config.ts';
export { parseScopeOption } from './commands/context.ts';
export type { CliContext } from './commands/context.ts';
export { MachinesCommand } from './commands/machines.ts';
export { ModelsCommand } from './commands/models.ts';
export { createCommandHandlers } from './commands/registry.ts';
export type { CommandHandler } from './commands/registry.ts';
export { RunRuntimeBuilder } from './commands/run-runtime.ts';
export { parseModelFlag } from './commands/run-options.ts';
export type { ResolvedRunEnvironment } from './commands/run-runtime.ts';
export { RunCommand } from './commands/run.ts';
export { RunsCommand } from './commands/runs.ts';
export { MachineCatalog } from './discovery/catalog.ts';
export type { DiscoveredMachine, MachineScope } from './discovery/catalog.ts';
export { fingerprintDirectory, fingerprintFile } from './discovery/fingerprint.ts';
export { extractMachineGraph } from './graph/extract.ts';
export { renderMachineDot, renderMachineMermaid } from './graph/renderers.ts';
export type {
  ExtractedMachineGraph,
  GraphDiagnostic,
  GraphStateSummary,
} from './graph/renderers.ts';
export { MachineGraphAnalyzer } from './graph/xstate-graph.ts';
export type {
  ContractViolationSummary,
  GraphAnalyzeOptions,
  GraphRenderFormat,
  MachineGraphAnalysis,
  MachinePathSummary,
  MachineSimulationResult,
  SimulationEvent,
  SimulationStep,
} from './graph/xstate-graph.ts';
export { TsModuleLoader } from './loader/ts-loader.ts';
export type { LoadedMachineModule } from './loader/ts-loader.ts';
export { CliPresenter } from './output/presenter.ts';
export type { CliPresenterOptions } from './output/presenter.ts';
export { RunStoreReader } from './commands/runs-reader.ts';
export type {
  RunTreeNode,
  RunInspectPayload,
  RunListQuery,
  EffectSummary,
} from './commands/runs-reader.ts';
export {
  LocalExecutionClient,
  type LocalRunRequest,
  type RunSummaryPayload,
} from './client/local-execution.ts';
export { exposedHost, type HostGrants } from './client/grants.ts';
export { globalHost, registeredProjects, requireProject } from './client/projects.ts';
export { clientRequest } from './client/request.ts';
export { openProject, type OpenProjectOptions } from './client/open.ts';
export { createLocalTuiAuth, LocalTuiAuth, type LocalTuiAuthOptions } from './client/local-auth.ts';
export { createProjectHost, scopeRun, type ProjectHostOptions } from './host/index.ts';
