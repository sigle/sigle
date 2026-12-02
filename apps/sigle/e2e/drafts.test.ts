import { contentField, startDraft, titleField, writeDraft } from "./editor";
import { API_URL } from "./env";
import { expect, test } from "./fixtures";

const draft = {
  title: "A draft that saves itself",
  content: "Written once, and still here after a reload.",
};

test.describe("drafts", () => {
  test("autosaves a new draft, which survives a reload", async ({
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    await page.goto("/");
    await startDraft(page);
    await writeDraft(page, draft);

    await page.reload();

    await expect(titleField(page)).toHaveValue(draft.title);
    await expect(contentField(page)).toHaveText(draft.content);
  });

  test("reopens a saved draft from the drafts list", async ({
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    await page.goto("/");
    await startDraft(page);
    await writeDraft(page, draft);

    // Back to the list and into the draft again, without a page load in
    // between: the editor must show what the autosave stored.
    await page.getByRole("link", { name: "Drafts" }).click();

    await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();

    const row = page.getByRole("listitem").filter({ hasText: draft.title });
    await row.getByRole("link", { name: draft.title }).click();

    await expect(titleField(page)).toHaveValue(draft.title);
    await expect(contentField(page)).toHaveText(draft.content);
  });

  test("deletes a draft from the drafts list", async ({
    createDraft,
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    await createDraft(draft);

    const kept = {
      title: "A draft to keep",
      content: "Deleting another draft leaves this one alone.",
    };

    await createDraft(kept);
    await page.goto("/dashboard/drafts");

    const row = page.getByRole("listitem").filter({ hasText: draft.title });
    const keptRow = page.getByRole("listitem").filter({ hasText: kept.title });

    await row.getByRole("button", { name: "Draft actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    await page
      .getByRole("dialog", { name: "Delete this draft?" })
      .getByRole("button", { name: "Delete" })
      .click();

    await expect(page.getByText("Draft deleted")).toBeVisible();
    await expect(row).toBeHidden();
    await expect(keptRow).toBeVisible();

    // Deleted from the API, not only from the list in the page.
    await page.reload();

    await expect(keptRow).toBeVisible();
    await expect(row).toBeHidden();
  });

  test("shows a failed save, and saves the changes with the next one", async ({
    browserErrors,
    page,
    signInWithApi,
  }) => {
    await signInWithApi();
    await page.goto("/");
    const draftId = await startDraft(page);

    // The API refuses the first save of the draft, as when it is down.
    const message = "The API is unavailable, try again later.";
    let isFirstSave = true;

    await page.route(`${API_URL}/api/drafts/${draftId}`, async (route) => {
      if (route.request().method() !== "PATCH" || !isFirstSave) {
        await route.fallback();
        return;
      }

      isFirstSave = false;
      await route.fulfill({ status: 503, json: { message } });
    });

    browserErrors.allow(/status of 503 .*\/api\/drafts\//);

    await titleField(page).fill(draft.title);
    await contentField(page).click();
    await page.keyboard.insertText(draft.content);

    await expect(
      page.getByRole("alert").filter({ hasText: message }),
    ).toBeVisible();

    // The next change saves all of them, the ones of the failed save too.
    await page.keyboard.insertText(" Saved on the second try.");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();

    await page.reload();

    await expect(titleField(page)).toHaveValue(draft.title);

    await expect(contentField(page)).toHaveText(
      `${draft.content} Saved on the second try.`,
    );
  });
});
