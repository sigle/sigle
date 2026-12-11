// @ts-check

import sitemap from "@astrojs/sitemap";
import fumadocs, { serializeSitemap } from "@fumadocs/astro";
import { remarkMdxMermaid } from "@fumadocs/satteri/remark-mdx-mermaid";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { appendFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/**
 * Keeps the Markdown copies of the pages, for AI tools, out of search results
 * so they do not compete with the HTML pages. Railway's `_headers` only
 * supports trailing wildcards, so each file gets its own rule.
 * @type {import("astro").AstroIntegration}
 */
const noindexMarkdown = {
  name: "noindex-markdown",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      const root = fileURLToPath(dir);
      const files = await readdir(root, { recursive: true });
      const rules = files
        .filter((file) => file.endsWith(".md"))
        .sort()
        .map((file) => `\n/${file}\n  X-Robots-Tag: noindex\n`);
      await appendFile(`${root}/_headers`, rules.join(""));
    },
  },
};

// https://astro.build/config
export default defineConfig({
  site: "https://docs.sigle.io",
  // Matches the links Fumadocs writes. Railway also serves `/page/`, and each
  // page's canonical URL points search engines to `/page`.
  trailingSlash: "never",
  integrations: [
    fumadocs({
      components: "./src/components/mdx.tsx",
      collections: { docs: { dir: "src/content/docs" } },
      includeProcessedMarkdown: true,
      lastModified: true,
      mdastPlugins: [remarkMdxMermaid()],
    }),
    sitemap({ serialize: serializeSitemap }),
    noindexMarkdown,
  ],
  vite: {
    plugins: [tailwindcss()],
    build: {
      // Mermaid 12 bundles ELK as a lazily loaded ~1.5 MB chunk.
      chunkSizeWarningLimit: 1600,
    },
  },
});
