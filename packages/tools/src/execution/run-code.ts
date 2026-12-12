import { CodemodeSandbox, type CodemodeResult } from '@earendil-works/pi-codemode';
import { executionEnvironment } from './environment.ts';
import { ExecutionJournal } from './journal.ts';
import { ExecutionLifetime } from './lifetime.ts';
import { failureResult, RunInterrupted } from './interruption.ts';
import { type CodeExecutionOptions, validateLimits } from './options.ts';
import { JournaledSandboxRun } from './sandbox-run.ts';

// Probe only the VM identity before reading a cached final result; never rerun the user's code.
const verifyVm = async (
  options: CodeExecutionOptions,
  journal: ExecutionJournal,
  lifetime: ExecutionLifetime,
): Promise<void> => {
  const sandbox = new CodemodeSandbox({ memoryLimitBytes: options.memoryLimitBytes });
  let verification: Promise<void> | undefined;
  try {
    const run = sandbox.start('return;', {
      startedAt: 0,
      seed: 0,
      signal: lifetime.signal,
      onStarted: (fingerprint): void => {
        verification = journal.verifyFingerprint(fingerprint);
        void verification.catch(() =>
          lifetime.stop('sandbox', 'Code execution VM fingerprint changed; replay refused'),
        );
      },
      onCall: (): void => lifetime.stop('sandbox', 'Unexpected VM probe call'),
    });
    const result = await run.result;
    await verification;
    lifetime.check();
    if (!result.ok || verification === undefined) {
      throw new RunInterrupted('sandbox', 'Code execution VM initialization failed');
    }
  } finally {
    await sandbox.close();
  }
};

const runJournaled = async (
  code: string,
  options: CodeExecutionOptions,
  lifetime: ExecutionLifetime,
): Promise<CodemodeResult> => {
  const environment = executionEnvironment(code, options);
  const journal = new ExecutionJournal(options.memo, lifetime);
  const header = await journal.initialize(environment.hash);
  await verifyVm(options, journal, lifetime);
  lifetime.check();
  let executed = false;
  const completed = await options.memo('codeExecution:v1:result', async () => {
    executed = true;
    lifetime.check();
    return new JournaledSandboxRun(options, environment, journal, lifetime).execute(code, header);
  });
  lifetime.check();
  if (!executed) {
    completed.deliveries.forEach(({ call, outcome, durationMs }) =>
      options.onDelivery?.(call, outcome, durationMs),
    );
  }
  return completed.result;
};

export const runCode = async (
  code: string,
  options: CodeExecutionOptions,
): Promise<CodemodeResult> => {
  try {
    validateLimits(options);
  } catch {
    return failureResult('sandbox', 'Invalid code execution limits');
  }
  const lifetime = new ExecutionLifetime(options.signal, options.timeoutMs);
  try {
    lifetime.check();
    return await lifetime.wait(runJournaled(code, options, lifetime));
  } catch (error) {
    return error instanceof RunInterrupted
      ? error.result
      : failureResult('sandbox', 'Code execution journal or sandbox failed');
  } finally {
    lifetime.dispose();
  }
};
