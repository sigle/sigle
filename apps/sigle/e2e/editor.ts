import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

/** The ID in the `/p/<id>` URL of a post or `/p/<id>/edit` of a draft. */
const postIdFromUrl = (page: Page): string => {
  const [, id] = /^\/p\/([^/]+)/.exec(new URL(page.url()).pathname) ?? [];

  if (id === undefined) {
    throw new Error(`No post ID in ${page.url()}`);
  }

  return id;
};

/**
 * Opens the editor on a new draft, from any page showing the header, and
 * returns the ID of the draft.
 */
export const startDraft = async (page: Page): Promise<string> => {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Write a post" }).click();
  // `/p/new` creates the draft, then redirects to its editor.
  await page.waitForURL(/\/p\/[^/]+\/edit$/);

  return postIdFromUrl(page);
};

export const titleField = (page: Page) => page.getByPlaceholder("Title");

export const contentField = (page: Page) =>
  page.getByRole("textbox", { name: "Content" });

/**
 * Writes the title and the content of the open draft, and waits for the
 * autosave to store them.
 */
export const writeDraft = async (
  page: Page,
  draft: { readonly title: string; readonly content: string },
): Promise<void> => {
  await titleField(page).fill(draft.title);
  await contentField(page).click();
  // Inserted at once, as a paste: the editor handles it like typed text.
  await page.keyboard.insertText(draft.content);

  // Every change shows "Saving…" until the debounced save of the last change
  // answers, so "Saved" after it means the server has all of them.
  await expect(page.getByText("Saving…")).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
};

/**
 * Replaces the title and the content of the open draft, and waits for the
 * autosave to store them.
 */
export const replaceDraft = async (
  page: Page,
  draft: { readonly title: string; readonly content: string },
): Promise<void> => {
  await titleField(page).fill(draft.title);
  await contentField(page).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  // Inserted at once, as a paste: the editor handles it like typed text.
  await page.keyboard.insertText(draft.content);

  await expect(page.getByText("Saving…")).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
};

/**
 * Opens the publish dialog of the open draft and confirms it: the wallet signs
 * the post, and the dialog follows the publish.
 */
export const startPublish = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Publish", exact: true }).click();

  const reviewDialog = page.getByRole("dialog", { name: "Ready to publish?" });
  const continueButton = reviewDialog.getByRole("button", {
    name: "Continue",
    exact: true,
  });
  const signAndPublishButton = reviewDialog.getByRole("button", {
    name: "Sign & publish",
    exact: true,
  });

  // First-time publishers go through a one-time permanence step before signing;
  // returning publishers sign straight from the review dialog.
  await expect(continueButton.or(signAndPublishButton)).toBeEnabled();

  if (await continueButton.isVisible()) {
    await continueButton.click();

    const firstPublishDialog = page.getByRole("dialog", {
      name: "Publishing your first story",
    });

    await firstPublishDialog.getByRole("checkbox").check();
    await firstPublishDialog
      .getByRole("button", { name: "Sign & publish", exact: true })
      .click();
    return;
  }

  await signAndPublishButton.click();
};

/**
 * Publishes the open draft from the publish dialog: the wallet signs the
 * post, the API uploads it, and the app lands on the public page of the post.
 * Returns the ID of the post.
 */
export const publishDraft = async (page: Page): Promise<string> => {
  await startPublish(page);

  await page.waitForURL(/\/p\/[^/]+\?published=true$/);

  return postIdFromUrl(page);
};

/**
 * Publishes an update to an already-published story from the publish dialog.
 */
export const publishUpdate = async (
  page: Page,
  options?: { readonly hidden?: boolean },
): Promise<void> => {
  await page.getByRole("button", { name: "Update", exact: true }).click();

  await page
    .getByRole("dialog", { name: "Publish an update?" })
    .getByRole("button", { name: "Sign & update", exact: true })
    .click();

  if (options?.hidden) {
    await page.waitForURL("/dashboard/published");
  } else {
    await page.waitForURL(/\/p\/[^/]+\?updated=true$/);
  }
};
