// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// openapi-fetch captures `fetch` when the client is created, so stub it
// before importing the route module graph afresh.
const callRoute = async (
  respond: (path: string) => Response | Promise<Response>,
) => {
  vi.stubGlobal("fetch", async (input: Request) =>
    respond(new URL(input.url).pathname),
  );
  vi.resetModules();
  const { GET } = await import("./route");

  return GET(new Request("http://localhost/api/feed/SP1"), {
    params: Promise.resolve({ username: "SP1" }),
  });
};

describe("rss feed route", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns 404 when the API does not know the user", async () => {
    const response = await callRoute(() =>
      Response.json({ message: "User not found" }, { status: 404 }),
    );

    expect(response.status).toBe(404);
  });

  it("returns 404 when the API rejects the address", async () => {
    const response = await callRoute(() =>
      Response.json({ message: "Invalid address" }, { status: 400 }),
    );

    expect(response.status).toBe(404);
  });

  it("returns 500 when the API fails", async () => {
    const response = await callRoute(() =>
      Response.json({ message: "boom" }, { status: 500 }),
    );

    expect(response.status).toBe(500);
  });

  it("returns the RSS feed when the user exists", async () => {
    const bodies = new Map([
      ["/api/users/SP1", { address: "SP1", profile: null }],
      ["/api/posts", { results: [], limit: 100, offset: 0, total: 0 }],
    ]);

    const response = await callRoute((path) =>
      Response.json(bodies.get(path), { status: 200 }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "application/rss+xml",
    );
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
  });

  it("returns the RSS feed when the waking API refuses the first connections", async () => {
    const bodies = new Map([
      ["/api/users/SP1", { address: "SP1", profile: null }],
      ["/api/posts", { results: [], limit: 100, offset: 0, total: 0 }],
    ]);
    const refused = new Set<string>();

    // What Node's fetch throws while Railway starts the sleeping API.
    const response = await callRoute((path) => {
      if (!refused.has(path)) {
        refused.add(path);
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("Connect Timeout Error"), {
            code: "UND_ERR_CONNECT_TIMEOUT",
          }),
        });
      }

      return Response.json(bodies.get(path), { status: 200 });
    });

    expect(response.status).toBe(200);
    expect(refused).toEqual(new Set(bodies.keys()));
  });

  it("requests the user and the posts in parallel", async () => {
    let userResolved = false;
    let postsRequestedBeforeUser = false;

    const handlers = new Map<string, () => Promise<Response>>([
      [
        "/api/users/SP1",
        async () => {
          await new Promise((resolve) => {
            setTimeout(resolve, 50);
          });
          userResolved = true;

          return Response.json({ address: "SP1", profile: null });
        },
      ],
      [
        "/api/posts",
        async () => {
          postsRequestedBeforeUser = !userResolved;

          return Response.json({
            results: [],
            limit: 100,
            offset: 0,
            total: 0,
          });
        },
      ],
    ]);

    const response = await callRoute((path) => handlers.get(path)!());

    expect(response.status).toBe(200);
    expect(postsRequestedBeforeUser).toBe(true);
  });

  it("keeps every ]]> of a title or excerpt inside its CDATA section", async () => {
    // The first `]]>` is escaped by the XML writer, the next ones are not.
    const text = 'A]]>B]]>]]><injected attr="x"/><![CDATA[C';

    const bodies = new Map([
      ["/api/users/SP1", { address: "SP1", profile: null }],
      [
        "/api/posts",
        {
          results: [
            {
              id: "post-1",
              title: text,
              excerpt: text,
              coverImage: null,
              contentWarning: null,
              createdAt: "2026-01-01T00:00:00.000Z",
            },
          ],
          limit: 100,
          offset: 0,
          total: 1,
        },
      ],
    ]);

    const response = await callRoute((path) =>
      Response.json(bodies.get(path), { status: 200 }),
    );

    const xml = await response.text();

    // A CDATA section ends at the first `]]>`, so what is left once every
    // section is removed is what an XML parser reads as markup.
    const markup = xml.replaceAll(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");

    expect(markup).not.toContain("<injected");
  });
});
