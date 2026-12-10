import { defineConfig, loadEnv } from "vite-plus";

export default defineConfig(({ mode }) => ({
  pack: {
    entry: ["src/main.ts"],
    format: ["esm"],
    // One file: a split chunk drops the named exports of a CommonJS package
    // re-exported with `export *`, such as `undici` in
    // `@effect/platform-node/Undici`.
    outputOptions: { codeSplitting: false },
    deps: {
      // Every dependency but sharp, which loads a native binary, is bundled:
      // the image then ships no other node_modules (see the Dockerfile), and
      // Node starts faster when it resolves and compiles one tree-shaken file
      // instead of thousands of package files.
      alwaysBundle: [/^(?!sharp(\/|$))/],
    },
  },
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    // Expose .env.test (without a prefix filter) as process.env in the tests
    env: loadEnv(mode, import.meta.dirname, ""),
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/test/**"],
      reporter: ["text-summary", "json-summary", "html"],
    },
  },
}));
