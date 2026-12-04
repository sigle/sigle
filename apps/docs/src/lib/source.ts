import { toFumadocsSource } from "@fumadocs/astro/source";
import { getCollection } from "astro:content";
import { loader } from "fumadocs-core/source";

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
