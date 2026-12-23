import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { b58ToStacksAddress } from "./address";
import { buildArchive } from "./build-archive";
import { LEGACY_IMAGE_SCHEME } from "./converters";
import { createZip, openZip } from "./zip";

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02,
]);
const JPG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe("buildArchive", () => {
  it("builds public-only R2 artifacts, resolves cross-bucket & base64 photos, and strips private data", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "sigle-build-test-"));
    const profileDir = path.join(root, "profile_buckets");
    const publicDir = path.join(root, "public_stories_buckets");
    const outDir = path.join(root, "out");
    const bnsCacheFile = path.join(root, "bns.jsonl");

    fs.mkdirSync(profileDir, { recursive: true });
    fs.mkdirSync(publicDir, { recursive: true });

    const identityBtc = "1123UdC4wF6CZ7Qrhv7cDoaSqTtg7pcVSG";
    const expectedStacks = b58ToStacksAddress(identityBtc);
    expect(expectedStacks).not.toBeNull();

    const appBucket = "1FjekDwqQhZJMoAMJnykA69gmr84qAZaDm";
    const otherBucket = "1BAUVLUniiFBjLgj3UvwyXAuT358gSKPxz";

    try {
      // 1. Profile bucket mapping identity -> appBucket
      const profileZip = createZip([
        {
          name: "profile.json",
          data: Buffer.from(
            JSON.stringify([
              {
                decodedToken: {
                  payload: {
                    claim: {
                      apps: {
                        "https://app.sigle.io": `https://gaia.blockstack.org/hub/${appBucket}/`,
                      },
                    },
                  },
                },
              },
            ]),
          ),
        },
      ]);
      fs.writeFileSync(path.join(profileDir, `${identityBtc}.zip`), profileZip);

      // 2. BNS enrichment cache
      fs.writeFileSync(
        bnsCacheFile,
        `${JSON.stringify({ address: expectedStacks, names: ["alice.btc", "alice.id.stx"] })}\n`,
      );

      // 3. Other bucket holding a cross-bucket photo
      const otherZip = createZip([
        {
          name: "publicStories.json",
          data: Buffer.from(JSON.stringify({ stories: [] })),
        },
        { name: "photos/cross.jpg", data: JPG_BYTES },
      ]);
      fs.writeFileSync(path.join(publicDir, `${otherBucket}.zip`), otherZip);

      // 4. Primary app bucket with Slate v1, TipTap v2, private encrypted file, and unreferenced photo
      const base64Png = `data:image/png;base64,${PNG_BYTES.toString("base64")}`;
      const appZip = createZip([
        {
          name: "publicStories.json",
          data: Buffer.from(
            JSON.stringify({
              stories: [
                {
                  id: "storyV2",
                  title: "TipTap Post",
                  type: "public",
                  createdAt: 1_700_000_000_000,
                },
                {
                  id: "storyV1",
                  title: "Slate Post",
                  type: "public",
                  createdAt: 1_600_000_000_000,
                },
                {
                  id: "storyEnc",
                  title: "Should Skip",
                  type: "public",
                  createdAt: 1_500_000_000_000,
                },
              ],
            }),
          ),
        },
        {
          name: "stories.json",
          data: Buffer.from(
            JSON.stringify({ cipherText: "secret-private-index" }),
          ),
        },
        {
          name: "privateOnly.json",
          data: Buffer.from(
            JSON.stringify({
              id: "privateOnly",
              title: "Secret",
              type: "private",
              content: "<p>Top secret</p>",
            }),
          ),
        },
        {
          name: "storyV2.json",
          data: Buffer.from(
            JSON.stringify({
              id: "storyV2",
              title: "TipTap Post",
              type: "public",
              contentVersion: "2",
              coverImage: `https://gaia.hiro.so/hub/${otherBucket}/photos/cross.jpg`,
              content: `<p>Hello</p><img src="${base64Png}" alt="Inline" />`,
              metaTitle: "SEO TipTap",
              canonicalUrl: "https://alice.example/post",
              createdAt: 1_700_000_000_000,
              updatedAt: 1_700_000_100_000,
            }),
          ),
        },
        {
          name: "storyV1.json",
          data: Buffer.from(
            JSON.stringify({
              id: "storyV1",
              title: "Slate Post",
              type: "public",
              content: {
                document: {
                  nodes: [
                    {
                      object: "block",
                      type: "paragraph",
                      nodes: [
                        { object: "text", leaves: [{ text: "From Slate" }] },
                      ],
                    },
                  ],
                },
              },
              createdAt: 1_600_000_000_000,
              updatedAt: 1_600_000_000_000,
            }),
          ),
        },
        {
          name: "storyEnc.json",
          data: Buffer.from(
            JSON.stringify({ cipherText: "encrypted-payload" }),
          ),
        },
        {
          name: "photos/unreferenced-private.png",
          data: Buffer.from([1, 2, 3, 4]),
        },
      ]);
      fs.writeFileSync(path.join(publicDir, `${appBucket}.zip`), appZip);

      const summary = buildArchive({
        profileDir,
        publicDir,
        outDir,
        bnsCacheFile,
      });

      expect(summary).toEqual({
        bucketsProcessed: 1,
        storiesExported: 2,
        storiesSkipped: 1,
        photosExported: 2,
        photosMissing: 0,
        addressIndexCount: 1,
        usernameIndexCount: 2,
      });

      // Verify static lookup files
      const byAddress: unknown = JSON.parse(
        fs.readFileSync(
          path.join(outDir, "by-address", `${expectedStacks}.json`),
          "utf8",
        ),
      );
      expect(byAddress).toEqual({
        address: expectedStacks,
        buckets: [appBucket],
        usernames: ["alice.btc", "alice.id.stx"],
      });

      const byUsername: unknown = JSON.parse(
        fs.readFileSync(
          path.join(outDir, "by-username", "alice.id.stx.json"),
          "utf8",
        ),
      );
      expect(byUsername).toEqual({
        username: "alice.id.stx",
        address: expectedStacks,
        buckets: [appBucket],
      });

      // Verify manifest & stories
      const manifest: unknown = JSON.parse(
        fs.readFileSync(
          path.join(outDir, "buckets", appBucket, "manifest.json"),
          "utf8",
        ),
      );
      expect(manifest).toMatchObject({
        bucketId: appBucket,
        storyCount: 2,
        imageCount: 2,
        stories: [
          expect.objectContaining({ id: "storyV2" }),
          expect.objectContaining({ id: "storyV1" }),
        ],
      });

      const storyV2: unknown = JSON.parse(
        fs.readFileSync(
          path.join(outDir, "buckets", appBucket, "stories", "storyV2.json"),
          "utf8",
        ),
      );
      expect(storyV2).toMatchObject({
        id: "storyV2",
        coverImage: expect.stringMatching(
          /^sigle-legacy-image:\/\/[a-f0-9]{16}\.jpg$/,
        ),
        markdown: expect.stringContaining(`![Inline](${LEGACY_IMAGE_SCHEME}`),
        canonicalUri: "https://alice.example/post",
        images: [expect.any(String), expect.any(String)],
      });

      // Verify private files & unreferenced photos were NOT exported
      expect(
        fs.existsSync(
          path.join(
            outDir,
            "buckets",
            appBucket,
            "stories",
            "privateOnly.json",
          ),
        ),
      ).toBe(false);
      expect(
        fs.existsSync(
          path.join(outDir, "buckets", appBucket, "stories", "storyEnc.json"),
        ),
      ).toBe(false);
      expect(
        fs.readdirSync(path.join(outDir, "buckets", appBucket, "photos")),
      ).toHaveLength(2);

      // Verify backup.zip contents
      const backupZip = openZip(
        path.join(outDir, "buckets", appBucket, "backup.zip"),
      );
      expect(backupZip).not.toBeNull();
      try {
        const entryNames = [...(backupZip?.entries.keys() ?? [])];
        expect(entryNames).toContain("README.txt");
        expect(
          entryNames.some(
            (n) => n.startsWith("posts/") && n.endsWith("-tiptap-post.md"),
          ),
        ).toBe(true);
        expect(
          entryNames.some(
            (n) => n.startsWith("posts/") && n.endsWith("-slate-post.md"),
          ),
        ).toBe(true);
        expect(entryNames.filter((n) => n.startsWith("images/"))).toHaveLength(
          2,
        );
      } finally {
        backupZip?.close();
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
