// @ts-check
import sitemap from "@astrojs/sitemap";
import fumadocs, { serializeSitemap } from "@fumadocs/astro";
import { remarkMdxMermaid } from "@fumadocs/satteri/remark-mdx-mermaid";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// https://astro.build/config
export default defineConfig({
  site: "https://docs.sigle.io",
  // Matches the links Fumadocs writes, and how Cloudflare serves the pages
  // (`html_handling` in wrangler.jsonc)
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
  ],
  vite: {
    plugins: [tailwindcss()],
    build: {
      // Mermaid 12 bundles ELK as a lazily loaded ~1.5 MB chunk.
      chunkSizeWarningLimit: 1600,
    },
  },
});
