import { defineConfig } from 'vitest/config';

// TSX in tests uses hono/jsx, as set in tsconfig.json.
export default defineConfig({
  test: { include: ['tests/**/*.test.{ts,tsx}'], environment: 'node' },
});
