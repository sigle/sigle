import { z } from "zod";
import { giveExplorerNft } from "./api";
import { contentField, publishDraft, startDraft, writeDraft } from "./editor";
import { expect, test } from "./fixtures";
import { expectImageLoaded, picturePath, STORAGE_URL } from "./images";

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

test.describe("pro plan", () => {
  test("activates Pro once the wallet holds an Explorer Guild NFT", async ({
    context,
    page,
    signInWithApi,
    wallet,
  }) => {
    await signInWithApi();
    await page.goto("/dashboard/plan");

    await expect(page.getByText("You're on the Free plan.")).toBeVisible();

    const checkWallet = page.getByRole("button", { name: "Check my wallet" });

    await checkWallet.click();

    await expect(
      page.getByText(/^No Explorer Guild NFT found yet\./),
    ).toBeVisible();

    await giveExplorerNft(context, wallet);
    await checkWallet.click();

    await expect(
      page.getByRole("dialog", { name: "Welcome aboard, Explorer" }),
    ).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(
      page.getByText("You're on Pro. Thanks for supporting Sigle."),
    ).toBeVisible();

    await expect(
      page.getByRole("heading", { name: "Unlock Pro" }),
    ).toBeHidden();

    // The API stored the plan: the editor now uploads a cover instead of
    // offering Pro.
    await startDraft(page);

    const fileChooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add cover image" }).click();
    await fileChooser;

    await expect(
      page.getByRole("dialog", { name: "Add a cover image with Pro" }),
    ).toBeHidden();
  });

  test("publishes a cover and an image uploaded in the editor", async ({
    context,
    page,
    signInWithApi,
  }) => {
    await signInWithApi({ plan: "pro" });
    await page.goto("/");
    await startDraft(page);

    await writeDraft(page, {
      title: "A story with pictures",
      content: "The picture below was uploaded from the editor.",
    });

    const storedImage = `img[src^="${STORAGE_URL}/"]`;

    const coverChooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add cover image" }).click();
    await (await coverChooser).setFiles(picturePath);

    // The editor shows a local preview until the upload answers.
    const editorCover = page.getByRole("img", { name: "Cover post" });

    await expect(editorCover).toHaveAttribute(
      "src",
      new RegExp(`^${STORAGE_URL}/`),
    );

    await expectImageLoaded(editorCover);

    await contentField(page).click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");

    // The save of the draft once the image is uploaded, holding the stored
    // cover and image. Registered first, as the save can answer before the
    // image is decoded.
    const imageSaved = page.waitForResponse((response) => {
      const request = response.request();

      if (
        request.method() !== "PATCH" ||
        !request.url().includes("/api/drafts/") ||
        !response.ok()
      ) {
        return false;
      }

      const draft = z
        .object({ content: z.string(), coverImage: z.string().nullable() })
        .safeParse(request.postDataJSON());

      return (
        draft.success &&
        draft.data.content.includes(`](${STORAGE_URL}/`) &&
        draft.data.coverImage?.startsWith(`${STORAGE_URL}/`) === true
      );
    });

    const imageChooser = page.waitForEvent("filechooser");
    await page.getByRole("option", { name: "Image", exact: true }).click();
    await (await imageChooser).setFiles(picturePath);

    await expectImageLoaded(contentField(page).locator(storedImage));

    await imageSaved;
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();

    const postId = await publishDraft(page);

    await expectImageLoaded(page.getByRole("img", { name: "Cover post" }));
    await expectImageLoaded(page.locator(storedImage));

    // A visitor without a session gets both images too.
    await context.clearCookies();
    await page.goto(`/p/${postId}`);

    await expectImageLoaded(page.getByRole("img", { name: "Cover post" }));
    await expectImageLoaded(page.locator(storedImage));
  });
});
