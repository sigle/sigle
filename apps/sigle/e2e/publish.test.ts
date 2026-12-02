import { publishDraft, startDraft, writeDraft } from "./editor";
import { expect, test } from "./fixtures";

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
    await startDraft(page);
    const draftId = new URL(page.url()).pathname.split("/").at(-2) ?? "";
    expect(draftId).not.toBe("");
    await writeDraft(page, draft);
    await publishDraft(page);

    await expect(
      page.getByRole("heading", { level: 1, name: draft.title }),
    ).toBeVisible();

    await expect(page.getByText(draft.content)).toBeVisible();

    // The public URL keeps the post's permanent ID from the draft, independent
    // of its Arweave transaction ID.
    const postId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    expect(postId).toBe(draftId);

    const author = `${wallet.address.slice(0, 6)}...${wallet.address.slice(-4)}`;

    await expect(
      page.getByRole("link", { name: `More from ${author}` }),
    ).toBeVisible();

    await expect(page.getByText("Stored on Arweave")).toBeVisible();
    await page.getByRole("button", { name: "Verify it yourself" }).click();

    const arweaveLink = page.getByRole("link", { name: "View on Arweave" });
    await expect(arweaveLink).toBeVisible();

    const arweaveHref = (await arweaveLink.getAttribute("href")) ?? "";
    const arweaveTxId = new URL(arweaveHref).pathname.split("/").at(-1) ?? "";
    expect(arweaveTxId).not.toBe("");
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
