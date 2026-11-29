import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    deps: { resolveDepSubpath: true },
    entry: ["src/index.ts"],
    sourcemap: true,
    clean: true,
    dts: true,
    platform: "neutral",
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/__generated__/**"],
      reporter: ["text-summary", "json-summary", "html"],
    },
  },
});
