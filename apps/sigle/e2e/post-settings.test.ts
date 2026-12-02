import type { Page } from "@playwright/test";
import { publishDraft, titleField } from "./editor";
import { expect, test } from "./fixtures";

const story = {
  title: "A story with its own settings",
  content: "Shared with a title and a description of its own.",
};

const openSettings = async (page: Page, draftId: string) => {
  await page.goto(`/p/${draftId}/edit`);
  await expect(titleField(page)).toHaveValue(story.title);
  await page.getByRole("button", { name: "Post settings" }).click();

  return page.getByRole("dialog", { name: "Post settings" });
};

/** Closes the settings and waits for the autosave to store them. */
const closeSettings = async (page: Page): Promise<void> => {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
};

test.describe("post settings", () => {
  test("publishes the tags and the search and social settings of a post", async ({
    createDraft,
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    const draftId = await createDraft(story);
    const settings = await openSettings(page, draftId);

    const tagField = settings.getByRole("textbox", {
      name: "Press enter to add new tag",
    });

    for (const tag of ["web3", "writing"]) {
      await tagField.fill(tag);
      await tagField.press("Enter");
    }

    await settings
      .getByRole("button", { name: /^Search and social preview/ })
      .click();

    const seo = {
      title: "A shorter title for search",
      description: "What readers find in search results and link previews.",
      canonical: "https://blog.example/a-story",
    };

    const meta = page.getByRole("dialog", {
      name: "Search and social preview",
    });
    // The labels end with a count of the characters.
    await meta.getByRole("textbox", { name: /^Title/ }).fill(seo.title);

    await meta
      .getByRole("textbox", { name: /^Description/ })
      .fill(seo.description);

    await meta
      .getByRole("textbox", { name: "Canonical link" })
      .fill(seo.canonical);

    // The link preview follows the fields.
    await expect(meta.getByText(seo.title)).toBeVisible();
    await expect(meta.getByText(seo.description)).toBeVisible();

    await closeSettings(page);
    await publishDraft(page);

    await expect(page.getByText("web3 · writing")).toBeVisible();

    // The <head> of the page, which has no roles: the title, and the meta
    // tags search engines and link previews read.
    await expect(page).toHaveTitle(`${seo.title} | Sigle`);

    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      seo.description,
    );

    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      seo.canonical,
    );
  });

  test("hides a post behind its content warning until the reader shows it", async ({
    createDraft,
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    const draftId = await createDraft(story);
    const settings = await openSettings(page, draftId);

    await settings.getByRole("combobox", { name: "Content warning" }).click();
    await page.getByRole("option", { name: "NSFW" }).click();

    await expect(
      settings.getByRole("combobox", { name: "Content warning" }),
    ).toContainText("NSFW");

    await closeSettings(page);
    await publishDraft(page);

    await expect(
      page.getByText("The writer marked this story NSFW"),
    ).toBeVisible();

    await expect(page.getByText(story.content)).toBeHidden();

    // Link previews don't show what the post says either.
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      "Content warning: NSFW",
    );

    await page.getByRole("button", { name: "Show anyway" }).click();

    await expect(page.getByText(story.content)).toBeVisible();
  });
});
