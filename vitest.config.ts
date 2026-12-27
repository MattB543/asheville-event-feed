import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

// Applied before Vitest starts its workers on Windows and Unix.
process.env.TZ = 'UTC';

// Nested worktrees contain independent copies of the suites and their dependencies.
const excluded = ['node_modules/**', '.next/**', '.claude/worktrees/**'];

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['**/*.test.ts'],
          exclude: [...excluded, '**/*.db.test.ts'],
        },
      },
      {
        // One file at a time: they share the test database
        extends: true,
        test: {
          name: 'db',
          include: ['**/*.db.test.ts'],
          exclude: excluded,
          globalSetup: ['test/dbGlobalSetup.ts'],
          setupFiles: ['test/dbSetup.ts'],
          pool: 'forks',
          poolOptions: { forks: { singleFork: true } },
        },
      },
    ],
  },
});
