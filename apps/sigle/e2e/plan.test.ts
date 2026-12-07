import { startDraft, writeDraft } from "./editor";
import { expect, test } from "./fixtures";

test.describe("free plan", () => {
  test("warns before the last free publish, then offers Pro once it's used", async ({
    page,
    publishStory,
    signInWithApi,
  }) => {
    await signInWithApi();
    await page.goto("/");
    await startDraft(page);

    await writeDraft(page, {
      title: "One story too many",
      content: "The second story of the day has to wait.",
    });

    const publishButton = page.getByRole("button", {
      name: "Publish",
      exact: true,
    });

    // The Free plan allows 1 publish a day, see `PUBLISH_LIMITS`.
    await publishButton.click();

    const review = page.getByRole("dialog", { name: "Ready to publish?" });

    await expect(
      review.getByText("This is your last free publish for today."),
    ).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(review).toBeHidden();

    // Another story uses the publish of the day.
    const draftUrl = page.url();

    await publishStory({
      title: "First story of the day",
      content: "The content of the first story of the day.",
    });

    await page.goto(draftUrl);
    await publishButton.click();

    const dialog = page.getByRole("dialog", {
      name: "You've used today's free publish",
    });

    await expect(
      dialog.getByText(
        /^Your story is saved\. Publish it (today|tomorrow) at .+, or right now with Pro\.$/,
      ),
    ).toBeVisible();

    await expect(
      dialog.getByRole("button", { name: "Sign & publish", exact: true }),
    ).toBeHidden();

    // The prompt opens the plan page in a new tab, keeping the draft open.
    const planPage = page.waitForEvent("popup");
    await dialog.getByRole("button", { name: "Get Pro" }).click();

    await expect(
      (await planPage).getByRole("heading", { name: "Unlock Pro" }),
    ).toBeVisible();
  });

  test("offers Pro for a cover image", async ({ page, signInWithApi }) => {
    await signInWithApi();
    await page.goto("/");
    await startDraft(page);

    await page.getByRole("button", { name: "Add cover image" }).click();

    const dialog = page.getByRole("dialog", {
      name: "Add a cover image with Pro",
    });

    await expect(dialog).toBeVisible();

    await expect(
      dialog.getByRole("button", { name: "Upgrade to Pro" }),
    ).toHaveAttribute("href", "/dashboard/plan");
  });
});
