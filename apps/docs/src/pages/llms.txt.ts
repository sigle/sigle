import type { APIRoute } from "astro";
import { source } from "@/lib/source";

const SECTION_LABELS = new Map([
  ["writing", "Writing on Sigle"],
  ["permanence", "Permanence & Verification"],
  ["developers", "Developers"],
  ["resources", "Resources"],
]);

const SECTION_ORDER = ["writing", "permanence", "developers", "resources"];

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = site ?? new URL("https://docs.sigle.io");
  const docs = source.getPages();
  // Pages are built as `<slug>/index.html`, so they are served with a slash.
  const toDocUrl = (url: string): string =>
    new URL(url.endsWith("/") ? url : `${url}/`, baseUrl).toString();

  const overview = docs.find((entry) => entry.slugs.length === 0);
  const grouped = new Map<string, typeof docs>();

  for (const entry of docs) {
    if (entry === overview) {
      continue;
    }

    const section = entry.slugs[0] ?? "other";
    const items = grouped.get(section) ?? [];
    items.push(entry);
    grouped.set(section, items);
  }

  const lines: Array<string> = [
    "# Sigle Documentation",
    "",
    "> Sigle is an open-source writing platform where published stories are signed with Stacks, archived permanently on Arweave, and timestamped on Bitcoin with OpenTimestamps.",
    "",
  ];

  if (overview) {
    const description = overview.data.description
      ? `: ${overview.data.description}`
      : "";
    lines.push(
      "## Overview",
      "",
      `- [${overview.data.title}](${toDocUrl(overview.url)})${description}`,
      "",
    );
  }

  const orderedSections = [
    ...SECTION_ORDER.filter((section) => grouped.has(section)),
    ...[...grouped.keys()]
      .filter((section) => !SECTION_ORDER.includes(section))
      .sort(),
  ];

  for (const section of orderedSections) {
    const entries = (grouped.get(section) ?? []).toSorted((a, b) =>
      a.url.localeCompare(b.url),
    );
    const label = SECTION_LABELS.get(section) ?? section;

    lines.push(`## ${label}`, "");

    for (const entry of entries) {
      const description = entry.data.description
        ? `: ${entry.data.description}`
        : "";
      lines.push(
        `- [${entry.data.title}](${toDocUrl(entry.url)})${description}`,
      );
    }

    lines.push("");
  }

  lines.push(
    "## Specifications",
    "",
    "- [OpenAPI Specification (Mainnet)](https://api.sigle.io/_openapi.json): REST API OpenAPI JSON schema.",
    "- [Post Metadata JSON Schema v1.0.0](https://json-schemas.sigle.io/posts/1.0.0.json): Draft 2020-12 JSON Schema for wallet-signed Sigle post metadata.",
    "",
  );

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};
