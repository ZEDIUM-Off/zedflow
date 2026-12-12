import { createActorClient, type ClientContract } from '@zf/client';
import { z } from 'zod';
import { clientValue } from './immutable.ts';
import { clientProjection, emittedProjection } from './projection.ts';
import { clientQueries, queryCapability } from './queries.ts';
import { clientSource } from './source.ts';
import type { ClientActor, ClientEvent, DefineActorClient, EventSchemas } from './types.ts';

const eventType = z.object({ type: z.string() });

const eventParser =
  <Schemas extends EventSchemas>(schemas: Schemas) =>
  (input: unknown): ClientEvent<Schemas> => {
    const { type } = eventType.parse(input);
    const schema = Object.hasOwn(schemas, type) ? schemas[type] : undefined;
    if (!schema) {
      throw new Error(`Undeclared client event: ${type}`);
    }
    const event = schema.parse(input);
    if (event.type !== type) {
      throw new Error('Client event schema changed its type');
    }
    return clientValue(event) as ClientEvent<Schemas>;
  };

const eventContracts = (schemas: EventSchemas): Readonly<Record<string, unknown>> =>
  clientValue(
    Object.fromEntries(
      Object.entries(schemas).map(([name, schema]) => {
        const contract = z.toJSONSchema(schema, { io: 'input' });
        const type = contract.properties?.['type'];
        if (typeof type !== 'object' || type.const !== name) {
          throw new Error(`Client event schema type must equal its key: ${name}`);
        }
        return [name, contract];
      }),
    ),
  );

const clientContract = (input: {
  readonly id: string;
  readonly version: number;
  readonly events: EventSchemas;
  readonly queries?: Readonly<Record<string, unknown>>;
}): ClientContract =>
  clientValue({
    id: z.string().min(1).parse(input.id),
    version: z.number().int().positive().parse(input.version),
    events: eventContracts(input.events),
    queries: Object.keys(input.queries ?? {}),
  });

/** One explicit projection for direct actors and trusted host contracts. Never owns actor lifetime. */
export const defineActorClient: DefineActorClient = (input) => {
  const parseEvent = eventParser(Object.freeze({ ...input.events }));
  const queries = clientQueries(input.queries);
  const inputSchema = input.input;
  const read = clientProjection(input);
  const emitted = emittedProjection(input.emitted);
  return Object.freeze({
    contract: clientContract(input),
    project: (snapshot: unknown) => read(snapshot).data,
    parseEvent,
    ...(inputSchema
      ? { parseInput: (value: unknown) => clientValue(inputSchema.parse(value)) }
      : {}),
    ...(emitted ? { emitted } : {}),
    ...queryCapability(queries, read),
    connect: (actor: ClientActor<ClientEvent<typeof input.events>>) =>
      createActorClient({
        source: clientSource(actor, { read, parseEvent, ...(emitted ? { emitted } : {}) }),
        queries,
        commands: Object.freeze({ ...input.commands }) as NonNullable<typeof input.commands>,
      }),
  });
};

/** Machines author the same actor contract; run identity and catalogs remain host capabilities. */
export const defineMachineClient: DefineActorClient = defineActorClient;
