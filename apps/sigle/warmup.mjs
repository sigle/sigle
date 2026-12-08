/**
 * Writes Node's compile cache for the website's server, so a start (each wake
 * from Railway's app sleeping) reuses the code compiled here instead of
 * compiling it again. The Docker build runs it with `NODE_COMPILE_CACHE` set,
 * as the user that runs the server: Node keeps the cache per user.
 *
 * It starts the standalone server and loads its routes, which compiles their
 * modules. The routes call the server itself as the API, which answers 404,
 * so the build reaches neither the API nor PostHog. The pages they rendered
 * are deleted, so the image keeps only the build's.
 */
import { readdirSync, rmSync } from "node:fs";
import { flushCompileCache } from "node:module";
import { setTimeout } from "node:timers/promises";

const origin = "http://127.0.0.1:3000";
const paths = ["/", "/p/warmup", "/u/warmup", "/p/new", "/dashboard"];

process.env.API_INTERNAL_URL = `${origin}/warmup`;
await import("./server.js");

const isReady = () =>
  fetch(`${origin}/health`).then(
    (response) => response.ok,
    () => false,
  );

for (let attempt = 1; !(await isReady()); attempt++) {
  if (attempt === 100) {
    throw new Error("The server didn't answer /health");
  }
  await setTimeout(100);
}

for (const path of paths) {
  // Reading the body waits for the whole page to render.
  await (await fetch(`${origin}${path}`)).arrayBuffer();
}

rmSync(new URL(".next/server/route-cache", import.meta.url), {
  recursive: true,
  force: true,
});

// Writes the cache now and exits, rather than stopping the server.
flushCompileCache();

if (readdirSync(process.env.NODE_COMPILE_CACHE).length === 0) {
  throw new Error("No compile cache was written");
}

process.exit(0);
