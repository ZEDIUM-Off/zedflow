import { z } from 'zod';
import { defineActorClient } from './define.ts';

/** Store context is application data: the default profile discloses lifecycle only. */
export const storeClient = defineActorClient({
  id: 'store',
  version: 1,
  snapshot: z.object({ status: z.enum(['active', 'done', 'error', 'stopped']) }),
  state: ({ status }) => status,
  status: ({ status }) => status,
  project: () => ({}),
  events: {},
});

export const createStoreClient = storeClient.connect;
export const defineStoreClient: typeof defineActorClient = defineActorClient;
