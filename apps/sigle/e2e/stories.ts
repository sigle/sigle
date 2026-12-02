import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Hides a story from its "Story actions" menu in `within`, the page of the
 * story or its row in the published stories, and confirms it.
 */
export const hideStory = async (
  page: Page,
  within: Page | Locator,
): Promise<void> => {
  await within.getByRole("button", { name: "Story actions" }).click();
  await page.getByRole("menuitem", { name: "Hide story" }).click();

  await page
    .getByRole("dialog", { name: "Hide this story?" })
    .getByRole("button", { name: "Hide story" })
    .click();
};

/**
 * Opens "Verify it yourself" on the page of a story and returns the Arweave
 * transaction ID of its current version.
 */
export const readArweaveTxId = async (page: Page): Promise<string> => {
  await page.getByRole("button", { name: "Verify it yourself" }).click();

  // The first of the links of the card, which lists the previous versions
  // below the current one.
  const link = page.getByRole("link", { name: "View on Arweave" }).first();
  await expect(link).toBeVisible();

  const href = await link.getAttribute("href");
  // The link is `<gateway>/<transaction ID>`.
  const txId =
    href === null ? undefined : new URL(href).pathname.split("/").at(-1);

  if (!txId) {
    throw new Error(`No Arweave transaction ID in ${href}`);
  }

  return txId;
};
