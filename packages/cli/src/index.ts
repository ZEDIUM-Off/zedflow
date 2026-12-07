export { parseCliArgs } from './args/parser.ts';
export type { CliFlags, ParsedCliArgs } from './args/parser.ts';
export { Command } from './command.ts';
export type { CommandOptions, CommandWriter } from './command.ts';
export { AuthCommand } from './commands/auth.ts';
export { ConfigCommand } from './commands/config.ts';
export {
  createDefaultGitRunner,
  createDefaultPnpmRunner,
  parseScopeOption,
} from './commands/context.ts';
export type {
  CliContext,
  GitRunner,
  PnpmRunner,
  PnpmRunResult,
  ProcessRunResult,
} from './commands/context.ts';
export { MachinesCommand } from './commands/machines.ts';
export { ModelsCommand } from './commands/models.ts';
export { PackagesCommand } from './commands/packages.ts';
export { createCommandHandlers } from './commands/registry.ts';
export type { CommandHandler } from './commands/registry.ts';
export { parseModelFlag, RunRuntimeBuilder } from './commands/run-runtime.ts';
export type { ResolvedRunEnvironment } from './commands/run-runtime.ts';
export { RunCommand } from './commands/run.ts';
export { RunsCommand } from './commands/runs.ts';
export { ToolsCommand } from './commands/tools.ts';
export { ActorScanner } from './discovery/actors-scan.ts';
export type { DiscoveredActor, DiscoveredActorScope } from './discovery/actors-scan.ts';
export { MachineCatalog } from './discovery/catalog.ts';
export type { DiscoveredMachine, MachineScope } from './discovery/catalog.ts';
export { fingerprintDirectory, fingerprintFile } from './discovery/fingerprint.ts';
export { ToolScanner } from './discovery/tools-scan.ts';
export type { DiscoveredTool, DiscoveredToolScope } from './discovery/tools-scan.ts';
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
export { PackageManager } from './packages/manager.ts';
export type {
  InstalledPackageInfo,
  PackageManagerOptions,
  PackageRemoveResult,
  PackageUpdateItem,
  ResolvedPackageRoot,
} from './packages/manager.ts';
export { discoverPackageManifests } from './packages/manifest.ts';
export type { PackageManifestDiscovery, PackageManifestFilter } from './packages/manifest.ts';
export { canonicalPackageKey, parsePackageSource } from './packages/source-parser.ts';
export type {
  GitPackageSource,
  LocalPackageSource,
  NpmPackageSource,
  ParsedPackageSource,
} from './packages/source-parser.ts';
export {
  ensureScopeWorkspace,
  installScopeDependencies,
  SCOPE_WORKSPACE_GLOBS,
} from './packages/workspace.ts';
export { MachineScaffolder, parseTemplateKind } from './scaffold/init.ts';
export type { ScaffoldMachineOptions, ScaffoldResult } from './scaffold/init.ts';
