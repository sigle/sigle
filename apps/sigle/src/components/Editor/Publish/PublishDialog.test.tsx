import { createPostSigningData, PostMetadataSchemaId } from "@sigle/sdk";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Result } from "better-result";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { useMultiStepToastStore } from "@/components/Shared/MultiStepToast";
import { EditorFormProvider } from "../EditorFormProvider";
import { useEditorStore } from "../store";
import { generateSigleMetadataFromForm } from "../utils";
import { PublishDialog } from "./PublishDialog";
import { waitForPublishCompletion } from "./wait-for-publish-completion";

const {
  capture,
  mutateAsync,
  push,
  request,
  queryData,
  queryErrors,
  queryPending,
} = vi.hoisted(() => ({
  capture: vi.fn(),
  mutateAsync: vi.fn(),
  push: vi.fn(),
  request: vi.fn(),
  // Data, error, and pending flags of the `useQuery` calls by path.
  queryData: new Map<string, unknown>(),
  queryErrors: new Set<string>(),
  queryPending: new Set<string>(),
}));

vi.mock(import("./PublishReview"), () => ({
  PublishReview: ({
    isFirstPublish,
    onPublish,
  }: {
    isFirstPublish?: boolean;
    onPublish: () => void;
  }) => (
    <button type="button" onClick={onPublish}>
      {isFirstPublish ? "Continue" : "Publish now"}
    </button>
  ),
}));

vi.mock(import("./wait-for-publish-completion"), () => ({
  waitForPublishCompletion: vi.fn(),
}));

// The testnet address of the account, and the public key it signs with.
const AUTHOR = "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W";
const AUTHOR_PUBLIC_KEY =
  "02530b77ba609f67e4069a4f04c165944e4d92fbddb73a3e67ad364de203a2c590";

vi.mock(import("../utils"), () => ({
  generateSigleMetadataFromForm: vi.fn().mockReturnValue({
    $schema: PostMetadataSchemaId.LATEST,
    content: {
      id: "d1",
      author: "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W",
      title: "A story title",
      body: "x",
    },
  }),
}));

vi.mock(import("@stacks/connect"), () => ({
  request,
}));

vi.mock(import("@/lib/sigle"), async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    sigleApiClient: {
      ...actual.sigleApiClient,
      useMutation: vi.fn().mockReturnValue({ mutateAsync }),
      useQuery: vi.fn().mockImplementation((_method: string, path: string) => ({
        data: queryData.get(path),
        isError: queryErrors.has(path),
        isPending: queryPending.has(path),
      })),
    },
  };
});

vi.mock(import("next/navigation"), () => ({
  useRouter: vi.fn().mockReturnValue({ push }),
}));

vi.mock(import("posthog-js/react"), () => ({
  usePostHog: vi.fn().mockReturnValue({
    capture,
  }),
}));

const waitForCompletion = vi.mocked(waitForPublishCompletion);

const post = {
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
};

let queryClient: QueryClient;

const renderDialog = (
  options?:
    | "processing"
    | {
        publishStatus?: "processing" | null;
        postId?: string | null;
        postHidden?: boolean;
      },
) => {
  const opts =
    typeof options === "string" ? { publishStatus: options } : (options ?? {});
  const publishStatus = opts.publishStatus ?? null;
  const postHidden = opts.postHidden ?? false;

  return render(
    <QueryClientProvider client={queryClient}>
      <EditorFormProvider
        post={{
          ...post,
          postId: opts.postId ?? null,
          postHidden,
          publishStatus,
        }}
      >
        <PublishDialog
          postId="d1"
          publishStatus={publishStatus}
          postHidden={postHidden}
        />
      </EditorFormProvider>
    </QueryClientProvider>,
  );
};

// Above the dialog's 1 s pause before it navigates.
const NAVIGATION_TIMEOUT = { timeout: 3000 };

describe("PublishDialog", () => {
  beforeEach(() => {
    queryClient = new QueryClient();
    request.mockResolvedValue({
      signature: "sig",
      publicKey: AUTHOR_PUBLIC_KEY,
    });
    queryData.set("/api/me", { id: "u1", address: AUTHOR, plan: "free" });
    mutateAsync.mockResolvedValue({ draftId: "d1", status: "pending" });
    useEditorStore.setState({ publishOpen: true });
  });

  afterEach(() => {
    vi.clearAllMocks();
    mutateAsync.mockReset();
    request.mockReset();
    waitForCompletion.mockReset();
    useEditorStore.getState().reset();
    useMultiStepToastStore.getState().reset();
    queryData.clear();
    queryErrors.clear();
    queryPending.clear();
  });

  it("Retry after an accepted publish follows it without signing again", async () => {
    const user = userEvent.setup();
    waitForCompletion
      .mockResolvedValueOnce(
        Result.err({
          message: "Failed to check the publishing status, please try again",
        }),
      )
      .mockResolvedValueOnce(Result.ok({ postId: "d1", arweaveTxId: "tx1" }));

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(expect.stringContaining("/p/d1"));
    }, NAVIGATION_TIMEOUT);
    expect(request).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(waitForCompletion).toHaveBeenCalledTimes(2);
  });

  it("Retry after the server reports a failed publish signs again", async () => {
    const user = userEvent.setup();
    waitForCompletion
      .mockResolvedValueOnce(
        Result.err({ message: "Failed to publish post", failed: true }),
      )
      .mockResolvedValueOnce(Result.ok({ postId: "d1", arweaveTxId: "tx1" }));

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(expect.stringContaining("/p/d1"));
    }, NAVIGATION_TIMEOUT);
    expect(push).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(mutateAsync).toHaveBeenCalledTimes(2);
  });

  it("Retry before the publish was accepted starts over", async () => {
    const user = userEvent.setup();
    mutateAsync.mockRejectedValueOnce(new Error("Server error"));
    waitForCompletion.mockResolvedValue(
      Result.ok({ postId: "d1", arweaveTxId: "tx1" }),
    );

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(2);
    });
    expect(mutateAsync).toHaveBeenCalledTimes(2);
  });

  it("resumes a publish in progress when the draft opens", async () => {
    useEditorStore.setState({ publishOpen: false });
    waitForCompletion.mockResolvedValue(
      Result.ok({ postId: "d1", arweaveTxId: "tx2" }),
    );

    renderDialog("processing");

    expect(
      await screen.findByText("Uploading data to Arweave"),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(expect.stringContaining("/p/d1"));
    }, NAVIGATION_TIMEOUT);
    expect(request).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("does not navigate after the dialog is gone", async () => {
    const { promise, resolve } =
      Promise.withResolvers<
        Awaited<ReturnType<typeof waitForPublishCompletion>>
      >();
    waitForCompletion.mockReturnValue(promise);

    const { unmount } = renderDialog("processing");

    await waitFor(() => {
      expect(waitForCompletion).toHaveBeenCalled();
    });
    unmount();
    resolve(Result.ok({ postId: "d1", arweaveTxId: "tx3" }));

    // Longer than the dialog's 1 s pause before it navigates.
    await new Promise((done) => {
      setTimeout(done, 1500);
    });
    expect(push).not.toHaveBeenCalled();
  });

  it("does not follow or navigate when the dialog unmounts before the publish is accepted", async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<{
      draftId: string;
      status: string;
    }>();
    mutateAsync.mockReturnValue(promise);

    const { unmount } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalled();
    });
    unmount();
    resolve({ draftId: "d1", status: "pending" });
    await new Promise((done) => {
      setTimeout(done, 0);
    });

    expect(waitForCompletion).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("does not open the wallet when the dialog unmounts while the wallet SDK loads", async () => {
    const user = userEvent.setup();
    const { unmount } = renderDialog();
    // The metadata is built right before the SDK import starts.
    vi.mocked(generateSigleMetadataFromForm).mockImplementationOnce(() => {
      unmount();
      return {
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "d1", author: AUTHOR, title: "t", body: "x" },
      };
    });

    await user.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => {
      expect(generateSigleMetadataFromForm).toHaveBeenCalled();
    });
    await new Promise((done) => {
      setTimeout(done, 50);
    });

    expect(request).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("shows the progress when the draft starts publishing after mount", async () => {
    waitForCompletion.mockResolvedValue(
      Result.ok({ postId: "d1", arweaveTxId: "tx3" }),
    );
    const dialog = (publishStatus: "processing" | null) => (
      <QueryClientProvider client={queryClient}>
        <EditorFormProvider post={{ ...post, publishStatus }}>
          <PublishDialog postId="d1" publishStatus={publishStatus} />
        </EditorFormProvider>
      </QueryClientProvider>
    );

    const { rerender } = render(dialog(null));
    rerender(dialog("processing"));

    await waitFor(() => {
      expect(waitForCompletion).toHaveBeenCalled();
    });
    expect(
      screen.queryByRole("button", { name: "Publish now" }),
    ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(expect.stringContaining("/p/d1"));
    }, NAVIGATION_TIMEOUT);
    expect(request).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("stops before the signature when the post is over the plan's size limit", async () => {
    const user = userEvent.setup();
    // About 2.7 KB with the signature, over a 2 KiB limit.
    vi.mocked(generateSigleMetadataFromForm).mockReturnValueOnce({
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "d1",
        author: AUTHOR,
        title: "A story title",
        body: "a".repeat(2500),
      },
    });
    queryData.set("/api/me/limits", {
      publish: { limit: 3, used: 0, resetsAt: null },
      publishMaxBytes: 2048,
    });
    queryData.set("/api/me", { id: "u1", address: AUTHOR, plan: "free" });

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    expect(
      await screen.findByText(
        "This post is 3 KiB, over the 2 KiB limit of your plan. Shorten it, or upgrade to Pro to publish posts up to 1 MiB.",
      ),
    ).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("shows the limit screen instead of the review above a lowered limit", () => {
    // Published 3 times before the Free limit went down to 1.
    queryData.set("/api/me/limits", {
      publish: {
        limit: 1,
        used: 3,
        resetsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
      publishMaxBytes: 256 * 1024,
    });

    renderDialog();

    expect(
      screen.getByRole("heading", { name: "You've used today's free publish" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get Pro" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Publish now" }),
    ).not.toBeInTheDocument();
  });

  it("stops before signing when the account isn't loaded", async () => {
    const user = userEvent.setup();
    queryData.delete("/api/me");

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    expect(
      await screen.findByText(
        "Your account isn't loaded yet. Try again in a moment.",
      ),
    ).toBeInTheDocument();
    expect(generateSigleMetadataFromForm).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("publishes the metadata signed by its author using SIP-018 structured data", async () => {
    const user = userEvent.setup();
    waitForCompletion.mockReturnValue(new Promise(() => {}));
    const metadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "d1",
        author: AUTHOR,
        title: "A story title",
        body: "Some story content",
      },
    };
    vi.mocked(generateSigleMetadataFromForm).mockReturnValueOnce(metadata);

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledOnce();
    });
    expect(generateSigleMetadataFromForm).toHaveBeenCalledWith(
      expect.objectContaining({ author: AUTHOR }),
    );
    const { domain, message } = createPostSigningData(metadata, {
      network: "testnet",
    });
    expect(request).toHaveBeenCalledWith("stx_signStructuredMessage", {
      domain,
      message,
    });
  });

  it("doesn't publish when the wallet signs with another account", async () => {
    const user = userEvent.setup();
    request.mockResolvedValue({
      signature: "sig",
      // The secp256k1 generator point, another account.
      publicKey:
        "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
    });

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    expect(
      await screen.findByText(
        "Your wallet signed with another account. Switch it to ST2PT2...SX0W and publish again.",
      ),
    ).toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("navigates with updated=true and invalidates caches when updating a published story", async () => {
    const user = userEvent.setup();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    waitForCompletion.mockResolvedValueOnce(
      Result.ok({ postId: "d1", arweaveTxId: "tx-v2" }),
    );

    renderDialog({ postId: "d1" });

    expect(screen.getByText("Publish an update?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/p/d1?updated=true");
    }, NAVIGATION_TIMEOUT);

    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: expect.arrayContaining(["get", "/api/posts/{postId}"]),
      }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["get", "/api/me/posts"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["get", "/api/drafts"],
    });
  });

  it("redirects to /dashboard/published when updating a hidden story", async () => {
    const user = userEvent.setup();
    waitForCompletion.mockResolvedValueOnce(
      Result.ok({ postId: "d1", arweaveTxId: "tx-hidden-v2" }),
    );

    renderDialog({ postId: "d1", postHidden: true });

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/dashboard/published");
    }, NAVIGATION_TIMEOUT);
  });

  it("walks first-time publishers through the permanence notice before signing", async () => {
    const user = userEvent.setup();
    queryData.set("/api/me/posts", {
      results: [],
      limit: 1,
      offset: 0,
      total: 0,
    });
    waitForCompletion.mockResolvedValueOnce(
      Result.ok({ postId: "d1", arweaveTxId: "tx-first" }),
    );

    renderDialog();

    expect(
      screen.getByText("Review your story details before publishing."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(
      screen.getByRole("heading", { name: "Publishing your first story" }),
    ).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledWith("first_publish_explainer_viewed", {
      postId: "d1",
    });

    const signButton = screen.getByRole("button", { name: "Sign & publish" });
    expect(signButton).toBeDisabled();

    await user.click(screen.getByRole("checkbox"));
    expect(signButton).toBeEnabled();

    await user.click(signButton);

    expect(capture).toHaveBeenCalledWith("first_publish_explainer_confirmed", {
      postId: "d1",
    });
    await waitFor(() => {
      expect(request).toHaveBeenCalledOnce();
    });
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/p/d1?published=true");
    }, NAVIGATION_TIMEOUT);
  });

  it("lets first-time publishers go back to review or keep as draft", async () => {
    const user = userEvent.setup();
    queryData.set("/api/me/posts", {
      results: [],
      limit: 1,
      offset: 0,
      total: 0,
    });

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Back to review" }));

    expect(
      screen.getByRole("heading", { name: "Ready to publish?" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Keep as draft" }));

    expect(capture).toHaveBeenCalledWith("first_publish_explainer_dismissed", {
      postId: "d1",
    });
    expect(useEditorStore.getState().publishOpen).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("skips the first-publish notice for returning publishers", async () => {
    const user = userEvent.setup();
    queryData.set("/api/me/posts", {
      results: [],
      limit: 1,
      offset: 0,
      total: 2,
    });
    waitForCompletion.mockReturnValue(new Promise(() => {}));

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledOnce();
    });
    expect(
      screen.queryByRole("heading", { name: "Publishing your first story" }),
    ).not.toBeInTheDocument();
  });

  it("shows the permanence notice when the post-count query fails", async () => {
    const user = userEvent.setup();
    queryErrors.add("/api/me/posts");

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(
      screen.getByRole("heading", { name: "Publishing your first story" }),
    ).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it("waits when the post-count query is still pending", async () => {
    const user = userEvent.setup();
    queryPending.add("/api/me/posts");

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    expect(request).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("heading", { name: "Publishing your first story" }),
    ).not.toBeInTheDocument();
  });

  it("shows the free signature reassurance while waiting on the wallet", async () => {
    const user = userEvent.setup();
    request.mockReturnValue(new Promise(() => {}));

    renderDialog();

    await user.click(screen.getByRole("button", { name: "Publish now" }));

    expect(
      await screen.findByText(
        "Free message signature — no transaction or gas fee.",
      ),
    ).toBeInTheDocument();
  });
});
