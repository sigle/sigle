import { metaLoader, pageLoader } from "@fumadocs/astro/loaders";
import { z } from "astro/zod";
import { defineCollection } from "astro:content";
import { pageSchema } from "fumadocs-core/source/schema";

export const collections = {
  docs: defineCollection({
    loader: pageLoader(),
    schema: pageSchema.extend({
      /** Shorter title for the sidebar, defaults to `title` */
      sidebarTitle: z.string().optional(),
    }),
  }),
  meta: defineCollection({ loader: metaLoader() }),
};
