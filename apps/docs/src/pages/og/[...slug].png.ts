import type { APIRoute, GetStaticPaths, InferGetStaticPropsType } from "astro";
import { getBreadcrumbItems } from "fumadocs-core/breadcrumb";
import { renderOgImage } from "@/lib/og-image";
import { ogImageSlug, source } from "@/lib/source";

export const prerender = true;

// The share image of each page, like `/og/writing/getting-started.png`
export const getStaticPaths = (() => {
  const tree = source.getPageTree();
  return source.getPages().map((page) => {
    // The page's top-level folder, like "Developers"
    const folder = getBreadcrumbItems(page.url, tree)[0]?.name;
    return {
      params: { slug: ogImageSlug(page.slugs) },
      props: {
        title: page.data.title,
        description: page.data.description,
        section: typeof folder === "string" ? folder : "Documentation",
      },
    };
  });
}) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;

export const GET: APIRoute<Props> = async ({ props }) =>
  new Response(new Uint8Array(await renderOgImage(props)), {
    headers: { "Content-Type": "image/png" },
  });
