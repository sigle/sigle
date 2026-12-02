import type { Page } from "@playwright/test";
import { contentField, publishDraft, startDraft, titleField } from "./editor";
import { expect, test } from "./fixtures";

/**
 * Picks a command of the slash menu with Enter, once the menu has filtered
 * the commands by the letters typed after the slash and selected `title`:
 * before that, Enter picks the first command of the full list.
 */
const pickCommand = async (page: Page, title: string): Promise<void> => {
  await expect(
    page
      .getByRole("listbox", { name: "Commands" })
      .getByRole("option", { name: title, selected: true }),
  ).toBeVisible();

  await page.keyboard.press("Enter");
};

/**
 * Selects the `text` just typed before the cursor, with the keyboard, which
 * shows the bubble menu of the editor.
 */
const selectTyped = async (page: Page, text: string): Promise<void> => {
  for (let index = 0; index < text.length; index++) {
    await page.keyboard.press("Shift+ArrowLeft");
  }
};

test.describe("rich content", () => {
  test("publishes headings, lists, links and bold text written in the editor", async ({
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    await page.goto("/");
    await startDraft(page);

    await titleField(page).fill("A story with some structure");
    await contentField(page).click();

    // A slash command turns the empty paragraph into a heading.
    await page.keyboard.type("/big");
    await pickCommand(page, "Big Heading");
    await page.keyboard.insertText("A section heading");
    await page.keyboard.press("Enter");

    // The button of an empty paragraph opens the same commands.
    await page.getByRole("button", { name: "Insert a block" }).click();
    // The button types the slash, then gives the focus back to the editor.
    await expect(contentField(page)).toBeFocused();
    await page.keyboard.type("bul");
    await pickCommand(page, "Bulleted list");
    await page.keyboard.insertText("First item");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("Second item");
    // Enter in an empty item leaves the list.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");

    const linkText = "Read the docs";
    await page.keyboard.insertText(linkText);
    await selectTyped(page, linkText);
    await page.getByRole("button", { name: "Link", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Link URL" })
      .fill("example.com/docs");
    await page.keyboard.press("Enter");
    // Applying the link moves the cursor after it and gives the focus back to
    // the editor; keys pressed before that land in the closing form.
    await expect(
      contentField(page).getByRole("link", { name: linkText }),
    ).toBeVisible();
    await expect(contentField(page)).toBeFocused();

    await page.keyboard.press("Enter");
    const boldText = "Strong words";
    await page.keyboard.insertText(boldText);
    await selectTyped(page, boldText);
    await page.getByRole("button", { name: "Bold" }).click();

    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await publishDraft(page);

    // The page renders the Markdown the editor stored.
    await expect(
      page.getByRole("heading", { level: 2, name: "A section heading" }),
    ).toBeVisible();

    // The list of the story, not the ones of the footer or the proof card.
    await expect(
      page
        .getByRole("list")
        .filter({ hasText: "First item" })
        .getByRole("listitem"),
    ).toHaveText(["First item", "Second item"]);

    // The editor adds the protocol a link was typed without.
    await expect(page.getByRole("link", { name: linkText })).toHaveAttribute(
      "href",
      "https://example.com/docs",
    );

    await expect(page.getByRole("strong")).toHaveText(boldText);
  });
});
