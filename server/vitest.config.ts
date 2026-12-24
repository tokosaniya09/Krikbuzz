import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Run test files sequentially to avoid shared-DB test pollution
    // (both auth.test.ts and simulate.test.ts use the same test emails)
    fileParallelism: false,
  },
});
