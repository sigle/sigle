import { toFumadocsSource } from "@fumadocs/astro/source";
import { getCollection } from "astro:content";
import { llms, loader } from "fumadocs-core/source";

export const source = loader({
  source: toFumadocsSource(
    await getCollection("docs"),
    await getCollection("meta"),
  ),
  baseUrl: "/",
  plugins: [
    {
      name: "sidebar-title",
      transformPageTree: {
        file(node, filePath) {
          const file = filePath ? this.storage.read(filePath) : undefined;
          if (
            file?.format === "page" &&
            "sidebarTitle" in file.data &&
            typeof file.data.sidebarTitle === "string"
          ) {
            node.name = file.data.sidebarTitle;
          }
          return node;
        },
      },
    },
  ],
});

/** The Markdown of pages, served as `<page>.md` for the page actions */
export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${page.url})

${await page.data.getText("processed")}`,
});

/**
 * The path of a page's share image under `/og/`, without `.png`: like
 * `writing/getting-started`, and `index` for `/`
 */
export const ogImageSlug = (slugs: Array<string>) => slugs.join("/") || "index";
