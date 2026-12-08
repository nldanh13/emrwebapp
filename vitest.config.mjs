import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.js', 'server/research/admin_reconciliation.test.js', 'server/research/source_merge.admin.test.js'],
  },
});
