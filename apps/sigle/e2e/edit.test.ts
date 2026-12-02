import type { Page } from "@playwright/test";
import {
  contentField,
  publishDraft,
  publishUpdate,
  replaceDraft,
  startDraft,
  titleField,
  writeDraft,
} from "./editor";
import { expect, test } from "./fixtures";

const original = {
  title: "First published edition",
  content: "Original body stored on Arweave.",
};

const revised = {
  title: "Revised published edition",
  content: "Updated body stored as revision two.",
};

const publishOriginal = async (page: Page): Promise<string> => {
  await startDraft(page);
  await writeDraft(page, original);
  await publishDraft(page);

  return new URL(page.url()).pathname.split("/").at(-1) ?? "";
};

const readCurrentArweaveTxId = async (page: Page): Promise<string> => {
  await page.getByRole("button", { name: "Verify it yourself" }).click();

  const arweaveLink = page
    .locator("dl")
    .getByRole("link", { name: "View on Arweave" });
  await expect(arweaveLink).toBeVisible();

  const href = (await arweaveLink.getAttribute("href")) ?? "";
  return new URL(href).pathname.split("/").at(-1) ?? "";
};

test.describe("editing published stories", () => {
  test("edits a published story, shows dashboard badges, publishes an update, and lists the previous version", async ({
    page,
    signIn,
  }) => {
    await page.goto("/");
    await signIn();
    const postId = await publishOriginal(page);
    const originalTxId = await readCurrentArweaveTxId(page);
    expect(originalTxId).not.toBe("");

    await page.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Edit story" }).click();
    await page.waitForURL(`/p/${postId}/edit`);

    await expect(titleField(page)).toHaveValue(original.title);
    await expect(page.getByRole("link", { name: "Published" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Update", exact: true }),
    ).toBeVisible();

    await replaceDraft(page, revised);

    // Navigating back to Published shows the unpublished changes badge.
    await page.getByRole("link", { name: "Published" }).click();
    await page.waitForURL("/dashboard/published");

    const publishedRow = page
      .getByRole("listitem")
      .filter({ hasText: original.title });
    await expect(
      publishedRow.getByText("Unpublished changes", { exact: true }),
    ).toBeVisible();

    // The working draft also appears in Drafts with an Editing badge.
    await page.goto("/dashboard/drafts");
    const draftRow = page
      .getByRole("listitem")
      .filter({ hasText: revised.title });
    await expect(draftRow.getByText("Editing", { exact: true })).toBeVisible();

    await draftRow.getByRole("button", { name: "Draft actions" }).click();
    await expect(
      page.getByRole("menuitem", { name: "View published" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Discard changes" }),
    ).toBeVisible();

    // Resume editing from Published and publish revision 2.
    await page.goto("/dashboard/published");
    await publishedRow.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Resume editing" }).click();
    await page.waitForURL(`/p/${postId}/edit`);

    await expect(titleField(page)).toHaveValue(revised.title);
    await expect(contentField(page)).toHaveText(revised.content);

    await publishUpdate(page);

    expect(new URL(page.url()).pathname).toBe(`/p/${postId}`);
    await expect(
      page.getByRole("heading", { level: 1, name: revised.title }),
    ).toBeVisible();
    await expect(page.getByText(revised.content)).toBeVisible();
    await expect(page.getByText(/· Updated /)).toBeVisible();

    const updatedTxId = await readCurrentArweaveTxId(page);
    expect(updatedTxId).not.toBe("");
    expect(updatedTxId).not.toBe(originalTxId);

    // Previous version v1 is listed inside "Verify it yourself".
    await expect(page.getByText("Previous versions")).toBeVisible();
    const v1Row = page.getByRole("listitem").filter({ hasText: "v1" });
    await expect(v1Row).toBeVisible();
    const v1Link = v1Row.getByRole("link", { name: "View on Arweave" });
    await expect(v1Link).toHaveAttribute(
      "href",
      new RegExp(`/${originalTxId}$`),
    );
  });

  test("discards unpublished changes without affecting the published story", async ({
    page,
    signIn,
  }) => {
    await page.goto("/");
    await signIn();
    const postId = await publishOriginal(page);

    await page.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Edit story" }).click();
    await page.waitForURL(`/p/${postId}/edit`);

    await replaceDraft(page, revised);

    await page.getByRole("button", { name: "Post settings" }).click();
    await page.getByRole("button", { name: "Discard changes" }).click();

    await page
      .getByRole("dialog", { name: "Discard unpublished changes?" })
      .getByRole("button", { name: "Discard changes" })
      .click();

    await page.waitForURL(`/p/${postId}`);
    await expect(
      page.getByRole("heading", { level: 1, name: original.title }),
    ).toBeVisible();
    await expect(page.getByText(original.content)).toBeVisible();

    await page.goto("/dashboard/published");
    const publishedRow = page
      .getByRole("listitem")
      .filter({ hasText: original.title });
    // The row first, else the badge is hidden only because the list is loading.
    await expect(publishedRow).toBeVisible();
    await expect(
      publishedRow.getByText("Unpublished changes", { exact: true }),
    ).toBeHidden();
  });

  test("edits a hidden story and returns to /dashboard/published", async ({
    page,
    signIn,
  }) => {
    await page.goto("/");
    await signIn();
    const postId = await publishOriginal(page);

    await page.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Hide story" }).click();
    await page
      .getByRole("dialog", { name: "Hide this story?" })
      .getByRole("button", { name: "Hide story" })
      .click();

    await page.waitForURL("/dashboard/published");

    const hiddenRow = page
      .getByRole("listitem")
      .filter({ hasText: original.title });
    await expect(hiddenRow.getByText("Hidden", { exact: true })).toBeVisible();

    await hiddenRow.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await page.waitForURL(`/p/${postId}/edit`);

    await replaceDraft(page, revised);

    // In Drafts, a working draft of a hidden post routes to /dashboard/published
    // instead of a 404 public post URL.
    await page.goto("/dashboard/drafts");
    const hiddenDraftRow = page
      .getByRole("listitem")
      .filter({ hasText: revised.title });
    await hiddenDraftRow.getByRole("button", { name: "Draft actions" }).click();
    // The open menu first, else the item is hidden only because it is closed.
    await expect(
      page.getByRole("menuitem", { name: "View in Published" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "View published" }),
    ).toBeHidden();

    await page.goto(`/p/${postId}/edit`);
    await publishUpdate(page, { hidden: true });

    const updatedHiddenRow = page
      .getByRole("listitem")
      .filter({ hasText: revised.title });
    await expect(updatedHiddenRow).toBeVisible();
    await expect(
      updatedHiddenRow.getByText("Hidden", { exact: true }),
    ).toBeVisible();
  });
});
