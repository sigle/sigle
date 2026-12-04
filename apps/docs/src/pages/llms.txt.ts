import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

const SECTION_LABELS = new Map([
  ["writing", "Writing on Sigle"],
  ["developers", "Developers"],
  ["resources", "Resources"],
]);

const SECTION_ORDER = ["writing", "developers", "resources"];

const toDocUrl = (site: URL, id: string): string => {
  const path = id === "index" ? "/" : `/${id}/`;

  return new URL(path, site).toString();
};

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = site ?? new URL("https://docs.sigle.io");
  const docs = (await getCollection("docs")).filter(
    (entry) => entry.id !== "404" && !entry.data.draft,
  );

  const overview = docs.find((entry) => entry.id === "index");
  const grouped = new Map<string, typeof docs>();

  for (const entry of docs) {
    if (entry.id === "index") {
      continue;
    }

    const section = entry.id.split("/")[0] ?? "other";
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
      `- [${overview.data.title}](${toDocUrl(baseUrl, overview.id)})${description}`,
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
      a.id.localeCompare(b.id),
    );
    const label = SECTION_LABELS.get(section) ?? section;

    lines.push(`## ${label}`, "");

    for (const entry of entries) {
      const description = entry.data.description
        ? `: ${entry.data.description}`
        : "";
      lines.push(
        `- [${entry.data.title}](${toDocUrl(baseUrl, entry.id)})${description}`,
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
