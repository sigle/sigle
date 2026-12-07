import {
  contentField,
  publishUpdate,
  replaceDraft,
  titleField,
} from "./editor";
import { expect, test } from "./fixtures";
import { hideStory, readArweaveTxId } from "./stories";

const original = {
  title: "First published edition",
  content: "Original body stored on Arweave.",
};

const revised = {
  title: "Revised published edition",
  content: "Updated body stored as revision two.",
};

test.describe("editing published stories", () => {
  test("opens a published story in the editor to update it", async ({
    page,
    publishStory,
    signInWithApi,
  }) => {
    await signInWithApi();
    const postId = await publishStory(original);

    await page.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Edit story" }).click();
    await expect(page).toHaveURL(`/p/${postId}/edit`);

    await expect(titleField(page)).toHaveValue(original.title);
    await expect(contentField(page)).toHaveText(original.content);

    await expect(
      page.getByRole("button", { name: "Update", exact: true }),
    ).toBeVisible();

    // The editor links back to the published stories, not to the drafts.
    await page.getByRole("link", { name: "Published" }).click();
    await expect(page).toHaveURL("/dashboard/published");
  });

  test("marks a story with unpublished changes in the dashboard", async ({
    editStory,
    page,
    publishStory,
    signInWithApi,
  }) => {
    await signInWithApi();
    const postId = await publishStory(original);
    await editStory(postId, revised);

    // The published story keeps its title, with a badge for the changes.
    await page.goto("/dashboard/published");

    const publishedRow = page
      .getByRole("listitem")
      .filter({ hasText: original.title });

    await expect(
      publishedRow.getByText("Unpublished changes", { exact: true }),
    ).toBeVisible();

    // The working draft is listed with the drafts, as an edit of the story.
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
  });

  test("resumes editing from the published stories", async ({
    editStory,
    page,
    publishStory,
    signInWithApi,
  }) => {
    await signInWithApi();
    const postId = await publishStory(original);
    await editStory(postId, revised);

    await page.goto("/dashboard/published");

    await page
      .getByRole("listitem")
      .filter({ hasText: original.title })
      .getByRole("button", { name: "Story actions" })
      .click();

    await page.getByRole("menuitem", { name: "Resume editing" }).click();
    await expect(page).toHaveURL(`/p/${postId}/edit`);

    await expect(titleField(page)).toHaveValue(revised.title);
    await expect(contentField(page)).toHaveText(revised.content);
  });

  test("publishes an update and lists the previous version", async ({
    editStory,
    page,
    publishStory,
    signInWithApi,
  }) => {
    // Publishing an update counts as a publish, over the Free daily limit.
    await signInWithApi({ plan: "pro" });
    const postId = await publishStory(original);
    const originalTxId = await readArweaveTxId(page);
    await editStory(postId, revised);

    await page.goto(`/p/${postId}/edit`);
    await publishUpdate(page);

    await expect(page).toHaveURL(`/p/${postId}?updated=true`);

    await expect(
      page.getByRole("heading", { level: 1, name: revised.title }),
    ).toBeVisible();

    await expect(page.getByText(revised.content)).toBeVisible();
    await expect(page.getByText(/· Updated /)).toBeVisible();

    // The update is a new upload, and the first one stays listed as v1.
    expect(await readArweaveTxId(page)).not.toBe(originalTxId);
    await expect(page.getByText("Previous versions")).toBeVisible();

    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: "v1" })
        .getByRole("link", { name: "View on Arweave" }),
    ).toHaveAttribute("href", new RegExp(`/${originalTxId}$`));
  });

  test("discards unpublished changes without affecting the published story", async ({
    editStory,
    page,
    publishStory,
    signInWithApi,
  }) => {
    await signInWithApi();
    const postId = await publishStory(original);
    await editStory(postId, revised);

    await page.goto(`/p/${postId}/edit`);
    await expect(titleField(page)).toHaveValue(revised.title);

    await page.getByRole("button", { name: "Post settings" }).click();
    await page.getByRole("button", { name: "Discard changes" }).click();

    await page
      .getByRole("dialog", { name: "Discard unpublished changes?" })
      .getByRole("button", { name: "Discard changes" })
      .click();

    await expect(page).toHaveURL(`/p/${postId}`);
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
    publishStory,
    signInWithApi,
  }) => {
    // Publishing an update counts as a publish, over the Free daily limit.
    await signInWithApi({ plan: "pro" });
    const postId = await publishStory(original);
    await hideStory(page, page);
    await expect(page).toHaveURL("/dashboard/published");

    const hiddenRow = page
      .getByRole("listitem")
      .filter({ hasText: original.title });
    await expect(hiddenRow.getByText("Hidden", { exact: true })).toBeVisible();

    await hiddenRow.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(page).toHaveURL(`/p/${postId}/edit`);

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
