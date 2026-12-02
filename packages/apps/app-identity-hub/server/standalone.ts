import path from 'node:path';

import {
  defineStandaloneServer,
  startNodeAppServer,
  type StandaloneServer,
  type StandaloneServerOptions,
} from '@nocobase/app-server/node';

import { createServer } from './embedded.js';
import appRuntime from './runtime.js';

const standalone = defineStandaloneServer({
  rootDir: path.resolve(import.meta.dirname, '..'),
  appRuntime,
  createServer,
});

export type { StandaloneServer, StandaloneServerOptions };

export const createStandaloneServer: (
  options?: StandaloneServerOptions,
) => Promise<StandaloneServer> = (options) => standalone.create(options);

export const startServer: (options?: StandaloneServerOptions) => void = (
  options,
) => {
  void (async () => {
    const app = await createStandaloneServer(options);
    try {
      await startNodeAppServer(app, {
        ...app.shutdownOptions,
        hostname: app.listenOptions.hostname,
        port: app.listenOptions.port,
        onListen: (info): void => {
          if (!app.listenOptions.startLog) return;
          console.log(
            `App server listening on http://${info.address}:${info.port}`,
          );
        },
      });
    } catch (error) {
      await app.close();
      throw error;
    }
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
};

if (import.meta.main) startServer();
