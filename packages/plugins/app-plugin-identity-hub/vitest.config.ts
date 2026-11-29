import { createNodeVitestConfig } from '@nocobase/dev-config/vitest/node';
import { defineConfig } from 'vitest/config';

// Server and database tests stay on Node. The client project only checks route registration;
// page rendering is left to the host application.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      createNodeVitestConfig({
        test: {
          name: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/client/**'],
        },
      }),
      createNodeVitestConfig({
        test: {
          name: 'client',
          include: ['tests/client/**/*.test.ts'],
        },
      }),
    ],
  },
});
