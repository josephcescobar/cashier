import { defineConfig } from "vitest/config";

// The integration tests share one local devnet and its single faucet, which
// serves one top-up at a time. Run the test files one after another so two of
// them never ask it for funds at the same moment.
export default defineConfig({
  test: {
    fileParallelism: false,
  },
});
