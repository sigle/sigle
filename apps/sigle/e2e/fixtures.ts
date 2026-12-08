import type { Page } from "@playwright/test";
import { test as base, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import type { SignInOptions, Story } from "./api";
import type { InstalledWallet } from "./wallet";
import { createDraft, editStory, publishStory, signInWithApi } from "./api";
import { createTestWallet, installWallet, TEST_WALLET_NAME } from "./wallet";

/**
 * Header carrying the client IP of a test, read by the e2e API server, see
 * `apps/server/src/test/e2e-server.ts`.
 */
const CLIENT_IP_HEADER = "x-e2e-client-ip";

/**
 * Host of the default avatars, which the app loads from the browser. The tests
 * answer its requests with `AVATAR_SVG`.
 */
const AVATAR_HOST = "api.dicebear.com";

const AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#9ca3af"/></svg>`;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

const isOutsideRequest = (url: string): boolean => {
  const { hostname, protocol } = new URL(url);

  return (
    (protocol === "http:" || protocol === "https:") &&
    !LOCAL_HOSTS.has(hostname) &&
    hostname !== AVATAR_HOST
  );
};

interface Fixtures {
  /**
   * The wallet installed in the browser, see `installWallet`. Each test has
   * its own, so its own account on the API: tests share no drafts, posts or
   * limits, and can run in any order.
   */
  wallet: InstalledWallet;
  /** Signs in through the UI with the wallet of the test. */
  signIn: () => Promise<void>;
  /**
   * Signs in with the wallet of the test without the UI, faster, see
   * `signInWithApi`.
   */
  signInWithApi: (options?: SignInOptions) => Promise<void>;
  /**
   * Creates a draft of the signed-in wallet without the editor, faster, see
   * `createDraft`. Returns its ID.
   */
  createDraft: (story: Story) => Promise<string>;
  /**
   * Publishes a story of the signed-in wallet without the editor, faster, and
   * opens its page, see `publishStory`. Returns its post ID.
   */
  publishStory: (story: Story) => Promise<string>;
  /**
   * Changes a published story of the signed-in wallet without the editor,
   * faster, leaving it with unpublished changes, see `editStory`.
   */
  editStory: (postId: string, story: Story) => Promise<void>;
  /**
   * Fails the test on an uncaught error or a console error in any of its
   * pages, which its assertions on the UI may not notice.
   */
  browserErrors: {
    /**
     * Lets the test pass with the errors matching `pattern`, such as the one
     * the browser logs for a request the test makes fail.
     */
    readonly allow: (pattern: RegExp) => void;
  };
}

export const test = base.extend<Fixtures>({
  browserErrors: [
    async ({ context }, provide) => {
      const errors: Array<string> = [];
      const allowed: Array<RegExp> = [];

      context.on("weberror", (error) => {
        errors.push(String(error.error()));
      });

      context.on("console", (message) => {
        if (message.type() === "error") {
          // The location names the resource of a failed request, which the
          // text leaves out.
          errors.push(`${message.text()} (${message.location().url})`);
        }
      });

      await provide({ allow: (pattern) => allowed.push(pattern) });

      expect(
        errors.filter(
          (error) => !allowed.some((pattern) => pattern.test(error)),
        ),
        "errors in the browser",
      ).toStrictEqual([]);
    },
    { auto: true },
  ],
  wallet: [
    async ({ context }, provide, testInfo) => {
      // A retry or a repeat starts from a new account too.
      const seed = [
        testInfo.testId,
        testInfo.repeatEachIndex,
        testInfo.retry,
      ].join(":");

      const wallet = await installWallet(context, createTestWallet(seed));

      // The API limits requests per client IP, and every test connects from
      // this machine: each sends an address of its own, derived from its seed.
      const [a = 0, b = 0, c = 0] = createHash("sha256").update(seed).digest();

      await context.setExtraHTTPHeaders({
        [CLIENT_IP_HEADER]: `10.${a}.${b}.${c}`,
      });

      await context.route(`https://${AVATAR_HOST}/**`, (route) =>
        route.fulfill({ contentType: "image/svg+xml", body: AVATAR_SVG }),
      );

      // The browser resolves no outside host (see `playwright.config.ts`), so
      // these requests fail. They still show that the app, or the test,
      // depends on an outside service.
      const outsideRequests: Array<string> = [];

      context.on("request", (request) => {
        if (isOutsideRequest(request.url())) {
          outsideRequests.push(request.url());
        }
      });

      await provide(wallet);

      expect(outsideRequests, "requests to outside services").toStrictEqual([]);
    },
    { auto: true },
  ],
  signIn: async ({ page }, provide) => {
    await provide(() => signInWithWallet(page));
  },
  signInWithApi: async ({ context, wallet }, provide) => {
    await provide((options) => signInWithApi(context, wallet, options));
  },
  createDraft: async ({ context }, provide) => {
    await provide((story) => createDraft(context, story));
  },
  publishStory: async ({ page, wallet }, provide) => {
    await provide((story) => publishStory(page, wallet, story));
  },
  editStory: async ({ context }, provide) => {
    await provide((postId, story) => editStory(context, postId, story));
  },
});

/**
 * Starts signing in from a page showing the header: picks the test wallet in
 * the Stacks Connect modal, which the app then asks to sign the Sign in with
 * Stacks message.
 */
export const connectWallet = async (page: Page): Promise<void> => {
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();

  await page
    .getByRole("listitem")
    .filter({ hasText: TEST_WALLET_NAME })
    .getByRole("button", { name: "Connect" })
    .click();
};

/** Signs in from a page showing the header, see `connectWallet`. */
const signInWithWallet = async (page: Page): Promise<void> => {
  await connectWallet(page);

  await expect(page.getByText("You are now logged in")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Account menu" }),
  ).toBeVisible();
};

export { expect } from "@playwright/test";
