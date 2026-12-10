import type { APIResponse, BrowserContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import {
  createPostMetadata,
  createPostSigningData,
  PostMetadataSchemaId,
} from "@sigle/sdk";
import { STACKS_TESTNET } from "@stacks/network";
import { createSiwsMessage } from "sign-in-with-stacks";
import { z } from "zod";
import type { TestWallet } from "./wallet";
import { API_URL, APP_URL } from "./env";
import { signMessage, signStructuredMessage, TEST_WALLET_ID } from "./wallet";

/**
 * Sends `data` to the API from the context, with its cookies and its client
 * IP, and from the website's origin as the browser does.
 */
const send = async (
  context: BrowserContext,
  method: "POST" | "PATCH",
  path: string,
  data: unknown,
): Promise<APIResponse> => {
  const response = await context.request.fetch(`${API_URL}${path}`, {
    method,
    data,
    headers: { origin: APP_URL },
  });

  await expect(response, `${method} ${path}`).toBeOK();

  return response;
};

/**
 * Puts the wallet in the API's `PRO_ADDRESSES`, as holding an Explorer Guild
 * NFT does on mainnet. Its account stays on its plan until the API checks it
 * again, as on `/api/me/plan/refresh`.
 */
export const giveExplorerNft = async (
  context: BrowserContext,
  wallet: TestWallet,
): Promise<void> => {
  await send(
    context,
    "POST",
    `/e2e/pro-addresses/${encodeURIComponent(wallet.address)}`,
    {},
  );
};

export interface SignInOptions {
  /**
   * The plan of the account, Free by default. Pro gives the wallet an
   * Explorer Guild NFT, see `giveExplorerNft`.
   */
  readonly plan?: "free" | "pro";
}

/**
 * Signs in the context with `wallet` as the website does, through Sign in
 * with Stacks, without its UI: the tests of the UI are in `auth.test.ts`.
 * Loads no page, the next one is signed in.
 */
export const signInWithApi = async (
  context: BrowserContext,
  wallet: TestWallet,
  { plan = "free" }: SignInOptions = {},
): Promise<void> => {
  if (plan === "pro") {
    await giveExplorerNft(context, wallet);
  }

  const nonce = await send(context, "POST", "/api/auth/siws/nonce", {});
  const message = createSiwsMessage({
    address: wallet.address,
    chainId: STACKS_TESTNET.chainId,
    domain: new URL(APP_URL).host,
    statement: "Sign in to Sigle.",
    nonce: z.object({ nonce: z.string() }).parse(await nonce.json()).nonce,
    uri: APP_URL,
    version: "1",
  });

  await send(context, "POST", "/api/auth/siws/verify", {
    message,
    signature: signMessage(wallet, message),
  });

  if (plan === "pro") {
    await send(context, "POST", "/api/me/plan/refresh", {});
  }

  // Signing in through the UI selects the wallet in Stacks Connect, which
  // sends it the requests to sign that follow, such as a publish.
  // Documents of other origins, such as the blank page a popup opens on, may
  // not have a storage.
  await context.addInitScript(
    ({ appUrl, walletId }) => {
      if (window.location.origin === appUrl) {
        window.localStorage.setItem("STX_PROVIDER", walletId);
      }
    },
    { appUrl: APP_URL, walletId: TEST_WALLET_ID },
  );
};

export interface Story {
  readonly title: string;
  readonly content: string;
}

/**
 * Creates a draft of the signed-in account holding `story`, as the editor
 * does with its autosave, without its UI. Returns the ID of the draft.
 */
export const createDraft = async (
  context: BrowserContext,
  story: Story,
): Promise<string> => {
  const draft = await send(context, "POST", "/api/drafts", {});
  const { id } = z.object({ id: z.string() }).parse(await draft.json());

  await send(context, "PATCH", `/api/drafts/${id}`, story);

  return id;
};

/**
 * Publishes a story of the signed-in `wallet` as the editor does, without its
 * UI: the tests of the UI are in `publish.test.ts`. Opens the public page of
 * the story and returns its post ID.
 */
export const publishStory = async (
  page: Page,
  wallet: TestWallet,
  story: Story,
): Promise<string> => {
  const context = page.context();
  const id = await createDraft(context, story);

  const metadata = createPostMetadata({
    $schema: PostMetadataSchemaId.LATEST,
    content: {
      id,
      author: wallet.address,
      title: story.title,
      body: story.content,
    },
  });

  await send(context, "POST", `/api/drafts/${id}/publish`, {
    metadata: {
      ...metadata,
      signature: signStructuredMessage(wallet, createPostSigningData(metadata)),
    },
  });

  // The API publishes in a job, which the editor waits for the same way.
  await expect
    .poll(async () => {
      const status = await context.request.get(
        `${API_URL}/api/drafts/${id}/publish`,
      );

      return z.object({ status: z.string() }).parse(await status.json()).status;
    })
    .toBe("completed");

  await page.goto(`/p/${id}`);

  return id;
};

/**
 * Changes a published story of the signed-in account as the editor does,
 * without its UI: its working draft gets `story`, and the published story
 * keeps the version it had until an update is published.
 */
export const editStory = async (
  context: BrowserContext,
  postId: string,
  story: Story,
): Promise<void> => {
  const draft = await send(context, "POST", `/api/me/posts/${postId}/edit`, {});
  const { id } = z.object({ id: z.string() }).parse(await draft.json());

  await send(context, "PATCH", `/api/drafts/${id}`, story);
};
