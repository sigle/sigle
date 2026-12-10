import type { components } from "@sigle/sdk";
import {
  publishDraft,
  startDraft,
  startPublish,
  titleField,
  writeDraft,
} from "./editor";
import { API_URL } from "./env";
import { expect, test } from "./fixtures";
import { readArweaveTxId } from "./stories";
import { shortAddress } from "./wallet";

const draft = {
  title: "A story worth publishing",
  content: "It goes from a draft to a public page.",
};

test.describe("publishing", () => {
  test("publishes a draft to its public page", async ({
    context,
    page,
    signInWithApi,
    wallet,
  }) => {
    await signInWithApi();
    await page.goto("/");
    const draftId = await startDraft(page);
    await writeDraft(page, draft);
    const postId = await publishDraft(page);

    await expect(
      page.getByRole("heading", { level: 1, name: draft.title }),
    ).toBeVisible();

    await expect(page.getByText(draft.content)).toBeVisible();

    // The public URL keeps the post's permanent ID from the draft, independent
    // of its Arweave transaction ID.
    expect(postId).toBe(draftId);

    await expect(
      page.getByRole("link", {
        name: `More from ${shortAddress(wallet.address)}`,
      }),
    ).toBeVisible();

    await expect(page.getByText("Stored on Arweave")).toBeVisible();

    const arweaveTxId = await readArweaveTxId(page);
    expect(arweaveTxId).not.toBe(postId);
    await expect(page.getByTitle(arweaveTxId)).toBeVisible();

    // The page is public: a visitor without a session reads the same story.
    await context.clearCookies();
    await page.goto(`/p/${postId}`);

    await expect(
      page.getByRole("heading", { level: 1, name: draft.title }),
    ).toBeVisible();

    await expect(page.getByText(draft.content)).toBeVisible();

    await expect(
      page.getByRole("button", { name: "Story actions" }),
    ).toBeHidden();
  });

  test("publishes a draft again after its publish failed", async ({
    createDraft,
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    const draftId = await createDraft(draft);
    await page.goto(`/p/${draftId}/edit`);
    await expect(titleField(page)).toHaveValue(draft.title);

    // The API accepts the publish, then its job fails, as when Arweave is
    // down. The request never reaches the API, which publishes nothing.
    const publishUrl = `${API_URL}/api/drafts/${draftId}/publish`;

    await page.route(publishUrl, (route) =>
      route.fulfill(
        route.request().method() === "POST"
          ? {
              status: 202,
              json: {
                draftId,
                status: "pending",
              } satisfies components["schemas"]["PublishDraftAccepted"],
            }
          : {
              json: {
                status: "failed",
                postId: null,
                arweaveTxId: null,
              } satisfies components["schemas"]["PublishDraftStatusResponse"],
            },
      ),
    );

    await startPublish(page);

    const dialog = page.getByRole("dialog", { name: "Publishing your story" });

    await expect(dialog.getByText("Failed to publish post")).toBeVisible();

    // Arweave is back: Retry signs and publishes the draft again.
    await page.unroute(publishUrl);
    await dialog.getByRole("button", { name: "Retry" }).click();

    // The publish job takes a few seconds, beyond the default of 5.
    await expect(page).toHaveURL(`/p/${draftId}?published=true`, {
      timeout: 20_000,
    });

    await expect(
      page.getByRole("heading", { level: 1, name: draft.title }),
    ).toBeVisible();
  });

  test("publishes a draft again after the API refused to publish it", async ({
    browserErrors,
    createDraft,
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    const draftId = await createDraft(draft);
    await page.goto(`/p/${draftId}/edit`);
    await expect(titleField(page)).toHaveValue(draft.title);

    // The API refuses the publish, as when it is down, and publishes nothing.
    const publishUrl = `${API_URL}/api/drafts/${draftId}/publish`;
    const message = "The API is unavailable, try again later.";

    await page.route(publishUrl, (route) =>
      route.fulfill({
        status: 503,
        json: {
          message,
        } satisfies components["schemas"]["InternalServerError"],
      }),
    );

    browserErrors.allow(/status of 503 .*\/publish\)$/);

    await startPublish(page);

    const dialog = page.getByRole("dialog", { name: "Publishing your story" });

    await expect(dialog.getByText(message)).toBeVisible();

    // The API is back: Retry signs and sends the draft again.
    await page.unroute(publishUrl);
    await dialog.getByRole("button", { name: "Retry" }).click();

    // The publish job takes a few seconds, beyond the default of 5.
    await expect(page).toHaveURL(`/p/${draftId}?published=true`, {
      timeout: 20_000,
    });

    await expect(
      page.getByRole("heading", { level: 1, name: draft.title }),
    ).toBeVisible();
  });

  test("publishes a draft again after the wallet refused to sign it", async ({
    createDraft,
    page,
    signInWithApi,
    wallet,
  }) => {
    await signInWithApi();
    const draftId = await createDraft(draft);
    await page.goto(`/p/${draftId}/edit`);
    await expect(titleField(page)).toHaveValue(draft.title);

    const rejected = wallet.rejectNext("stx_signStructuredMessage");
    await startPublish(page);
    await rejected;

    const dialog = page.getByRole("dialog", { name: "Publishing your story" });

    await expect(
      dialog.getByText("Wallet signature request was cancelled or failed."),
    ).toBeVisible();

    // The wallet signs the next request: Retry signs and publishes the draft.
    await dialog.getByRole("button", { name: "Retry" }).click();

    // The publish job takes a few seconds, beyond the default of 5.
    await expect(page).toHaveURL(`/p/${draftId}?published=true`, {
      timeout: 20_000,
    });

    await expect(
      page.getByRole("heading", { level: 1, name: draft.title }),
    ).toBeVisible();
  });
});
