import { z } from 'zod';
import { defineTool, type ZedflowTool } from '../custom/define-tool.ts';
import {
  type TraceCount,
  type TraceFilter,
  type TracePage,
  type TracePageQuery,
  TraceReader,
} from './trace-reader.ts';

export const traceSummarySchema = z
  .object({
    type: z.string().min(1).optional(),
    actorId: z.string().min(1).optional(),
  })
  .strict();

export const traceReadSchema = z
  .object({
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    type: z.string().min(1).optional(),
    actorId: z.string().min(1).optional(),
    tail: z.boolean().optional(),
  })
  .strict();

export type TraceSummaryInput = z.output<typeof traceSummarySchema>;
export type TraceReadInput = z.output<typeof traceReadSchema>;

export interface TraceSummaryOutput extends TraceCount {
  readonly filePath: string;
}

const buildTraceFilter = (input: {
  readonly type?: string | undefined;
  readonly actorId?: string | undefined;
}): TraceFilter => ({
  ...(input.type !== undefined ? { type: input.type } : {}),
  ...(input.actorId !== undefined ? { actorId: input.actorId } : {}),
});

const buildPageQuery = (input: TraceReadInput): TracePageQuery => ({
  ...buildTraceFilter(input),
  ...(input.offset !== undefined ? { offset: input.offset } : {}),
  ...(input.limit !== undefined ? { limit: input.limit } : {}),
});

const createTraceSummaryTool = (
  reader: TraceReader,
): ZedflowTool<TraceSummaryInput, TraceSummaryOutput> =>
  defineTool({
    name: 'trace_summary',
    label: 'Trace Summary',
    description:
      'Summarize a JSONL trace file with total entries, per-type counts, and malformed line count.',
    schema: traceSummarySchema,
    readOnly: true,
    replay: 'safe',
    tags: ['trace', 'observability'],
    run: async (input): Promise<TraceSummaryOutput> => {
      const counts = await reader.count(buildTraceFilter(input));
      return { filePath: reader.filePath, ...counts };
    },
  });

const createTraceReadTool = (reader: TraceReader): ZedflowTool<TraceReadInput, TracePage> =>
  defineTool({
    name: 'trace_read',
    label: 'Trace Read',
    description: 'Read bounded paginated or trailing entries from a local JSONL trace file.',
    schema: traceReadSchema,
    readOnly: true,
    replay: 'safe',
    tags: ['trace', 'observability'],
    run: async (input): Promise<TracePage> => {
      if (input.tail === true) {
        return reader.tail(input.limit, buildTraceFilter(input));
      }
      return reader.readPage(buildPageQuery(input));
    },
  });

export const createTraceTools = (
  traceFilePath: string,
): readonly [
  ZedflowTool<TraceSummaryInput, TraceSummaryOutput>,
  ZedflowTool<TraceReadInput, TracePage>,
] => {
  const reader = new TraceReader(traceFilePath);
  return [createTraceSummaryTool(reader), createTraceReadTool(reader)];
};
