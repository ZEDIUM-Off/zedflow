import { serveStdio } from '../../src/index.ts';
import { createFakeHost } from './fake-host.ts';

const server = serveStdio(createFakeHost().host);
await server.closed;
