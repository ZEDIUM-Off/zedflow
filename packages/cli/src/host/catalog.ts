import { resolve } from 'node:path';
import {
  DurableRunner,
  openFsBackend,
  openMemoryBackend,
  type StoredCheckpoint,
} from '@zf/durable';
import { createKitEffectPolicyResolver } from '@zf/kit';
import type { CliContext } from '../commands/context.ts';
import { RunRuntimeBuilder, type ResolvedRunEnvironment } from '../commands/run-runtime.ts';
import { MachineCatalog, type DiscoveredMachine } from '../discovery/catalog.ts';
import type { ProjectHostOptions } from './options.ts';

export interface HostMachine {
  readonly entry: DiscoveredMachine;
  readonly env: ResolvedRunEnvironment;
  readonly runner: DurableRunner;
}

export interface LocatedRun {
  readonly runner: DurableRunner;
  readonly stored: StoredCheckpoint;
}

export class HostCatalog {
  public readonly machines = new Map<string, HostMachine>();
  public readonly runners = new Set<DurableRunner>();
  readonly #options: ProjectHostOptions;
  #admissions: DurableRunner | undefined;

  public constructor(options: ProjectHostOptions) {
    this.#options = options;
  }

  public async initialize(ctx: CliContext): Promise<void> {
    const entries = (await new MachineCatalog(ctx.paths).list()).filter(
      (entry) => this.#options.machineId === undefined || entry.id === this.#options.machineId,
    );
    const builder = new RunRuntimeBuilder();
    for (const entry of entries) {
      const env = await builder.prepare(ctx, entry, this.#options.flags);
      const runner = await this.#open(env);
      this.runners.add(runner);
      this.machines.set(entry.id, { entry, env, runner });
    }
    await this.#addDefault(ctx);
  }

  public get admissions(): DurableRunner {
    if (this.#admissions === undefined) {
      throw new Error('Host is not initialized');
    }
    return this.#admissions;
  }

  public assertProject(projectId: string): void {
    if (projectId !== this.#options.projectId) {
      throw new Error('Project is outside this host');
    }
  }

  public machine(machineId: string): HostMachine {
    const machine = this.machines.get(machineId);
    if (machine === undefined) {
      throw new Error('Machine is not registered in this scope');
    }
    return machine;
  }

  public async locate(runId: string): Promise<LocatedRun> {
    for (const runner of this.runners) {
      const entry = await runner.index.get(runId);
      if (entry === undefined) {
        continue;
      }
      this.#assertMachine(entry.machineId);
      const stored = await runner.backend.load(runId);
      if (stored === undefined || stored.runId !== runId || stored.machineId !== entry.machineId) {
        throw new Error('Run index and checkpoint identity do not match');
      }
      return { runner, stored };
    }
    throw new Error('Run not found');
  }

  #assertMachine(machineId: string): void {
    if (this.#options.machineId !== undefined && machineId !== this.#options.machineId) {
      throw new Error('Run is outside the machine scope');
    }
  }

  async #addDefault(ctx: CliContext): Promise<void> {
    const dir = resolve(ctx.paths.cwd, this.#options.flags.dir ?? ctx.paths.runsDir('project'));
    const ephemeral = this.#options.flags.ephemeral;
    const runner = await DurableRunner.open(ephemeral ? openMemoryBackend() : openFsBackend(dir));
    this.runners.add(runner);
    this.#admissions = runner;
  }

  async #open(env: ResolvedRunEnvironment): Promise<DurableRunner> {
    return DurableRunner.open(env.ephemeral ? openMemoryBackend() : openFsBackend(env.runsDir), {
      resolveEffectPolicy: createKitEffectPolicyResolver(env.tools),
      ...(env.restartLimit !== undefined ? { restartLimit: env.restartLimit } : {}),
    });
  }
}
