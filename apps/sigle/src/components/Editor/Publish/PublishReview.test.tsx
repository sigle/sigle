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

describe("PublishReview", () => {
  it("counts every publish of the window, above a lowered limit too", () => {
    queryData.set("/api/me/limits", {
      publish: { limit: 1, used: 3, resetsAt: null },
      publishMaxBytes: 256 * 1024,
    });
    queryData.set("/api/me", { id: "u1", address: "ST1", plan: "free" });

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

    expect(
      screen.getByText(/You published 3 times in the last 24 hours\./),
    ).toBeInTheDocument();
  });
});
