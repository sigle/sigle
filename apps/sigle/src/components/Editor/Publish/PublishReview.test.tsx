import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { Dialog } from "@/components/ui/dialog";
import { EditorFormProvider } from "../EditorFormProvider";
import { PublishReview } from "./PublishReview";

const { queryData } = vi.hoisted(() => ({
  // Data of the `useQuery` calls by path.
  queryData: new Map<string, unknown>(),
}));

vi.mock(import("./ReviewGeneral"), () => ({
  PublishReviewGeneral: () => <div />,
}));

vi.mock(import("@/lib/sigle"), async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    sigleApiClient: {
      ...actual.sigleApiClient,
      useQuery: vi.fn().mockImplementation((_method: string, path: string) => ({
        data: queryData.get(path),
      })),
    },
  };
});

vi.mock(import("posthog-js/react"), () => ({
  usePostHog: vi.fn().mockReturnValue({ capture: vi.fn() }),
}));

const renderReview = () =>
  render(
    <Dialog open>
      <EditorFormProvider
        post={{
          id: "d1",
          postId: null,
          postHidden: false,
          title: "A story title",
          content: "Some story content",
          metaTitle: null,
          metaDescription: null,
          coverImage: null,
          tags: [],
          canonicalUri: null,
          contentWarning: null,
          publishStatus: null,
          createdAt: "2024-01-01T00:00:00.000Z",
          updatedAt: "2024-01-01T00:00:00.000Z",
        }}
      >
        <PublishReview onPublish={vi.fn()} />
      </EditorFormProvider>
    </Dialog>,
  );

const LAST_FREE_PUBLISH = /^This is your last free publish for today\./;

describe("PublishReview", () => {
  it.each([
    { plan: "free", limit: 3, used: 2, isWarned: true },
    { plan: "free", limit: 3, used: 1, isWarned: false },
    { plan: "pro", limit: 20, used: 19, isWarned: false },
  ])(
    "warns before the last free publish: $plan, $used of $limit",
    ({ plan, limit, used, isWarned }) => {
      queryData.set("/api/me/limits", {
        publish: { limit, used, resetsAt: null },
        publishMaxBytes: 256 * 1024,
      });
      queryData.set("/api/me", { id: "u1", address: "ST1", plan });

      renderReview();

      expect(Boolean(screen.queryByText(LAST_FREE_PUBLISH))).toBe(isWarned);
    },
  );
});
