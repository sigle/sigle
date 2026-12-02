import { publishDraft, startDraft, writeDraft } from "./editor";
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
});
