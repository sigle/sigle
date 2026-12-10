import type { MetadataRoute } from "next";
import { env } from "@/env";

export default function sitemap(): MetadataRoute.Sitemap {
  if (env.NEXT_PUBLIC_STACKS_ENV !== "mainnet") {
    return [];
  }

  return [
    {
      url: env.NEXT_PUBLIC_APP_URL,
      changeFrequency: "weekly",
      priority: 1,
    },
  ];
}
