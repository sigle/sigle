/**
 * Writes Node's compile cache for the server bundle, so a start reuses the
 * code compiled here instead of compiling the bundle again. The Docker build
 * runs it with `NODE_COMPILE_CACHE` set, once per user that runs the server.
 *
 * Importing the bundle loads it without starting the server: `src/main.ts`
 * only launches when it is the entry point (`import.meta.main`).
 */
import { flushCompileCache } from "node:module";

await import("./dist/main.mjs");

// Writes the cache now and exits, rather than waiting for a timer that a
// bundled module may have started.
flushCompileCache();
process.exit(0);
