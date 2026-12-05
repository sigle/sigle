import type { Page } from "@playwright/test";
import { titleField } from "./editor";
import { expect, test } from "./fixtures";
import { hideStory } from "./stories";

const story = {
  title: "A story to take down",
  content: "Published first, then hidden by its author.",
};

const storyHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: story.title });

const notFoundHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "This page doesn’t exist" });

test.describe("published stories", () => {
  test("hides a story from its page, its link and the profile", async ({
    page,
    signInWithApi,
    publishStory,
    wallet,
    browserErrors,
  }) => {
    // The browser logs the 404 of the page of the hidden story as an error.
    browserErrors.allow(
      /^Failed to load resource: the server responded with a status of 404 .*\/p\//,
    );
    await signInWithApi();
    const postId = await publishStory(story);

    await hideStory(page, page);

    // The toast shows once the story's page and profile are expired.
    await expect(page.getByText("Story hidden")).toBeVisible();

    // The author lands on their published stories, where it is marked hidden.
    await expect(page).toHaveURL("/dashboard/published");

    const row = page.getByRole("listitem").filter({ hasText: story.title });
    await expect(row.getByText("Hidden", { exact: true })).toBeVisible();

    // Its link shows the not found page, with its status.
    const response = await page.goto(`/p/${postId}`);

    expect(response?.status()).toBe(404);

    await expect(notFoundHeading(page)).toBeVisible();
    await expect(storyHeading(page)).toBeHidden();

    await page.goto(`/u/${wallet.address}`);

    // The profile of the author is back to its empty state.
    await expect(
      page.getByRole("heading", { name: "Write your first story" }),
    ).toBeVisible();

    await expect(page.getByText(story.title)).toBeHidden();
  });

  test("shows a hidden story again from the dashboard", async ({
    page,
    signInWithApi,
    publishStory,
  }) => {
    await signInWithApi();
    const postId = await publishStory(story);

    await page.goto("/dashboard/published");

    const row = page.getByRole("listitem").filter({ hasText: story.title });
    await hideStory(page, row);

    await expect(row.getByText("Hidden", { exact: true })).toBeVisible();

    await row.getByRole("button", { name: "Story actions" }).click();
    await page.getByRole("menuitem", { name: "Show on blog" }).click();

    await expect(page.getByText("Story shown on your blog")).toBeVisible();
    await expect(row.getByText("Hidden", { exact: true })).toBeHidden();

    await row.getByRole("link", { name: story.title }).click();
    await expect(page).toHaveURL(`/p/${postId}`);

    await expect(storyHeading(page)).toBeVisible();
    await expect(page.getByText(story.content)).toBeVisible();
  });

  test("opens a published story in the editor from the profile", async ({
    page,
    signInWithApi,
    publishStory,
    wallet,
  }) => {
    await signInWithApi();
    const postId = await publishStory(story);

    await page.goto(`/u/${wallet.address}`);
    await page.getByRole("button", { name: "Post actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();

    await expect(page).toHaveURL(`/p/${postId}/edit`);
    await expect(titleField(page)).toHaveValue(story.title);
  });
});
