import {
  type AnyStateMachine,
  ContractViolationError,
  type EventObject,
  initialTransition,
  type StateValue,
  type TransitionCheck,
  transition,
} from 'xstate';

export type SimulationEvent = EventObject & Readonly<Record<string, unknown>>;

export interface ContractViolationSummary {
  readonly kind: 'invariant' | 'ensures';
  readonly assertion: string;
  readonly machineId: string;
  readonly eventType?: string;
  readonly sourceId?: string;
  readonly message: string;
}

export interface SimulationStep {
  readonly index: number;
  readonly event: SimulationEvent | null;
  readonly value: StateValue;
  readonly status: string;
  readonly check?: TransitionCheck<EventObject>;
  readonly violation?: ContractViolationSummary;
}

export interface MachineSimulationResult {
  readonly id: string;
  readonly initial: StateValue;
  readonly steps: readonly SimulationStep[];
  readonly finalValue: StateValue;
  readonly finalStatus: string;
  readonly violation?: ContractViolationSummary;
}

interface SnapshotView {
  readonly value: StateValue;
  readonly status: string;
  readonly check: (event: EventObject) => TransitionCheck<EventObject>;
}

type StepOutcome =
  | { readonly ok: true; readonly raw: unknown; readonly view: SnapshotView }
  | { readonly ok: false; readonly violation: ContractViolationSummary };

interface SimulationCursor {
  readonly raw: unknown;
  readonly view: SnapshotView;
}

const toViolationSummary = (error: ContractViolationError): ContractViolationSummary => ({
  kind: error.kind,
  assertion: error.assertion,
  machineId: error.machineId,
  ...(error.eventType !== undefined ? { eventType: error.eventType } : {}),
  ...(error.sourceId !== undefined ? { sourceId: error.sourceId } : {}),
  message: error.message,
});

const readSnapshotView = (raw: unknown): SnapshotView => {
  const record = raw as {
    readonly value?: StateValue;
    readonly status?: unknown;
    readonly check?: (event: EventObject) => TransitionCheck<EventObject>;
  };
  return {
    value: record.value ?? '',
    status: typeof record.status === 'string' ? record.status : 'active',
    check:
      typeof record.check === 'function'
        ? (event: EventObject) => record.check?.(event) ?? { status: 'unhandled' }
        : () => ({ status: 'unhandled' }),
  };
};

const tryStep = (fn: () => readonly [unknown, unknown]): StepOutcome => {
  try {
    const tuple = fn();
    return { ok: true, raw: tuple[0], view: readSnapshotView(tuple[0]) };
  } catch (error: unknown) {
    if (error instanceof ContractViolationError) {
      return { ok: false, violation: toViolationSummary(error) };
    }
    throw error;
  }
};

const buildViolationResult = (
  machineId: string,
  initial: StateValue,
  steps: readonly SimulationStep[],
  violation: ContractViolationSummary,
): MachineSimulationResult => {
  const last = steps[steps.length - 1];
  return {
    id: machineId,
    initial,
    steps,
    finalValue: last?.value ?? '',
    finalStatus: 'error',
    violation,
  };
};

const applySimulationEvent = (
  machine: AnyStateMachine,
  cursor: SimulationCursor,
  event: SimulationEvent,
  index: number,
): { readonly step: SimulationStep; readonly next?: SimulationCursor } => {
  const check = cursor.view.check(event);
  const outcome = tryStep(() =>
    transition(machine, cursor.raw as Parameters<typeof transition>[1], event),
  );
  if (!outcome.ok) {
    return {
      step: {
        index,
        event,
        value: cursor.view.value,
        status: 'error',
        check,
        violation: outcome.violation,
      },
    };
  }
  return {
    step: { index, event, value: outcome.view.value, status: outcome.view.status, check },
    next: { raw: outcome.raw, view: outcome.view },
  };
};

const runEventLoop = (
  machine: AnyStateMachine,
  initial: SimulationCursor,
  events: readonly SimulationEvent[],
): MachineSimulationResult => {
  const initialValue = initial.view.value;
  let cursor = initial;
  const steps: SimulationStep[] = [
    { index: 0, event: null, value: initialValue, status: cursor.view.status },
  ];
  for (const [idx, event] of events.entries()) {
    if (cursor.view.status !== 'active') {
      break;
    }
    const applied = applySimulationEvent(machine, cursor, event, idx + 1);
    steps.push(applied.step);
    if (applied.next === undefined && applied.step.violation !== undefined) {
      return buildViolationResult(machine.id, initialValue, steps, applied.step.violation);
    }
    cursor = applied.next ?? cursor;
  }
  return {
    id: machine.id,
    initial: initialValue,
    steps,
    finalValue: cursor.view.value,
    finalStatus: cursor.view.status,
  };
};

export const simulateMachine = (
  machine: AnyStateMachine,
  events: readonly SimulationEvent[],
  input?: unknown,
): MachineSimulationResult => {
  const init = tryStep(() => initialTransition(machine, input));
  if (!init.ok) {
    const step: SimulationStep = {
      index: 0,
      event: null,
      value: '',
      status: 'error',
      violation: init.violation,
    };
    return buildViolationResult(machine.id, '', [step], init.violation);
  }
  return runEventLoop(machine, { raw: init.raw, view: init.view }, events);
};
