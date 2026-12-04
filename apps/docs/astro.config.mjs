// @ts-check
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import mermaid from "astro-mermaid";
import { defineConfig } from "astro/config";

// https://astro.build/config
export default defineConfig({
  site: "https://docs.sigle.io",
  integrations: [
    mermaid({ autoTheme: true }),
    starlight({
      title: "Sigle",
      description:
        "Documentation for Sigle, an open-source writing platform where published stories are signed with Stacks, archived permanently on Arweave, and timestamped on Bitcoin.",
      favicon: "/favicon.ico",
      lastUpdated: true,
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://www.sigle.io/github",
        },
        {
          icon: "discord",
          label: "Discord",
          href: "https://www.sigle.io/discord",
        },
        {
          icon: "x.com",
          label: "X",
          href: "https://www.sigle.io/twitter",
        },
      ],
      editLink: {
        baseUrl: "https://github.com/sigle/sigle/edit/main/apps/docs/",
      },
      customCss: ["./src/styles/custom.css"],
      components: {
        Footer: "./src/components/Footer.astro",
      },
      sidebar: [
        { slug: "index", label: "Overview" },
        {
          label: "Writing on Sigle",
          items: [
            { slug: "writing/getting-started" },
            { slug: "writing/editor-and-publishing" },
            { slug: "writing/profile-and-bns" },
            { slug: "writing/rss-feeds" },
            { slug: "writing/buy-an-explorer-nft" },
          ],
        },
        {
          label: "Developers",
          items: [
            { slug: "developers/overview" },
            { slug: "developers/protocol-and-schemas" },
            { slug: "developers/api" },
            { slug: "developers/sdk" },
            { slug: "developers/testnet" },
            { slug: "developers/architecture" },
            { slug: "developers/contributing" },
          ],
        },
        {
          label: "Resources",
          items: [{ slug: "resources/links" }],
        },
      ],
    }),
    sitemap(),
  ],
  vite: {
    build: {
      // Mermaid 12 bundles ELK as a lazily loaded ~1.5 MB chunk.
      chunkSizeWarningLimit: 1600,
    },
  },
});
