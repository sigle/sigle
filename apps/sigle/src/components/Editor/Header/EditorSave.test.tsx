import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, beforeEach, vi } from "vite-plus/test";
import { EditorFormProvider } from "../EditorFormProvider";
import { EditorTipTap } from "../EditorTiptap";
import { useEditorStore } from "../store";
import { EditorSave } from "./EditorSave";

interface MutateOptions {
  onSuccess?: () => void;
  onError?: (error: Error) => void;
  onSettled?: () => void;
}

interface MutateVars {
  body: {
    content: string;
  };
}

interface HookOptionsRef {
  current?: MutateOptions;
}

const { mutate, hookOptions } = vi.hoisted(() => {
  const hookOptions: HookOptionsRef = {};
  const mutate = vi.fn((_vars: MutateVars) => {
    hookOptions.current?.onError?.(new Error("offline"));
    hookOptions.current?.onSettled?.();
  });

  return { mutate, hookOptions };
});

vi.mock(import("react-tweet"), () => ({
  Tweet: () => null,
}));

vi.mock(import("@/lib/sigle"), async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    sigleApiClient: {
      ...actual.sigleApiClient,
      useMutation: vi
        .fn()
        .mockImplementation(
          (_method: string, _path: string, options?: MutateOptions) => {
            hookOptions.current = options;
            return { mutate };
          },
        ),
    },
  };
});

vi.mock(import("next/navigation"), () => ({
  useParams: vi.fn().mockReturnValue({ postId: "test-post-id" }),
  useSearchParams: vi.fn().mockReturnValue(new URLSearchParams()),
}));

vi.mock(import("posthog-js/react"), () => ({
  usePostHog: vi.fn().mockReturnValue({
    capture: vi.fn(),
  }),
}));

vi.mock(import("@/hooks/useWindowSize"), () => ({
  useWindowSize: () => ({ width: 1024, height: 768 }),
}));

vi.mock(import("../BubbleMenu"), () => ({
  EditorBubbleMenu: vi.fn().mockReturnValue(null),
}));

vi.mock(import("../FloatingMenu"), () => ({
  EditorFloatingMenu: vi.fn().mockReturnValue(null),
}));

vi.mock(import("../BottomInfo"), () => ({
  EditorBottomInfo: vi.fn().mockReturnValue(null),
}));

const defaultPost = {
  id: "test-id",
  postId: null,
  postHidden: false,
  title: "",
  content: "",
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

describe("editor save - leave guard", () => {
  beforeEach(() => {
    mutate.mockReset();
    mutate.mockImplementation((_vars: MutateVars) => {
      hookOptions.current?.onError?.(new Error("offline"));
      hookOptions.current?.onSettled?.();
    });
    useEditorStore.getState().reset();
  });

  it("keeps asking before leaving after a failed save, and retries it", async () => {
    render(
      <EditorFormProvider post={defaultPost}>
        <EditorTipTap />
        <EditorSave />
      </EditorFormProvider>,
    );

    await waitFor(() => {
      expect(useEditorStore.getState().editor).toBeDefined();
    });

    useEditorStore.getState().editor?.commands.insertContent("Hello");

    await waitFor(
      () => {
        expect(mutate).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 },
    );

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "offline",
    );

    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(mutate).toHaveBeenCalledTimes(2);
  }, 10_000);

  it("autosaves working edit drafts of published posts", async () => {
    render(
      <EditorFormProvider post={{ ...defaultPost, postId: defaultPost.id }}>
        <EditorTipTap />
        <EditorSave />
      </EditorFormProvider>,
    );

    await waitFor(() => {
      expect(useEditorStore.getState().editor).toBeDefined();
    });

    useEditorStore.getState().editor?.commands.insertContent("Edited");

    await waitFor(
      () => {
        expect(mutate).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 },
    );
  }, 10_000);

  it("cancels pending autosaves and leave prompt while discarding", async () => {
    render(
      <EditorFormProvider post={{ ...defaultPost, postId: defaultPost.id }}>
        <EditorTipTap />
        <EditorSave />
      </EditorFormProvider>,
    );

    await waitFor(() => {
      expect(useEditorStore.getState().editor).toBeDefined();
    });

    useEditorStore.getState().editor?.commands.insertContent("Unsaved");
    useEditorStore.getState().setDiscardingDraftId("test-post-id");

    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("resumes autosaving when a discard fails while a save was pending", async () => {
    render(
      <EditorFormProvider post={{ ...defaultPost, postId: defaultPost.id }}>
        <EditorTipTap />
        <EditorSave />
      </EditorFormProvider>,
    );

    await waitFor(() => {
      expect(useEditorStore.getState().editor).toBeDefined();
    });

    await act(async () => {
      useEditorStore.getState().editor?.commands.insertContent("Unsaved");
    });

    await act(async () => {
      useEditorStore.getState().setDiscardingDraftId("test-post-id");
    });

    // Wait past the 2 s debounce while discard is active to confirm the
    // original timer was cancelled.
    await new Promise((resolve) => {
      setTimeout(resolve, 2200);
    });
    expect(mutate).not.toHaveBeenCalled();

    // Discard fails and clears `discardingDraftId`: autosave must reschedule.
    await act(async () => {
      useEditorStore.getState().setDiscardingDraftId(null);
    });

    await waitFor(
      () => {
        expect(mutate).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 },
    );
  }, 10_000);

  it("serializes overlapping saves so a newer edit waits for the in-flight save", async () => {
    const pending: Array<MutateVars> = [];
    mutate.mockImplementation((vars: MutateVars) => {
      pending.push(vars);
    });

    render(
      <EditorFormProvider post={{ ...defaultPost, postId: defaultPost.id }}>
        <EditorTipTap />
        <EditorSave />
      </EditorFormProvider>,
    );

    await waitFor(() => {
      expect(useEditorStore.getState().editor).toBeDefined();
    });

    await act(async () => {
      useEditorStore.getState().editor?.commands.insertContent("First");
    });

    await waitFor(
      () => {
        expect(pending).toHaveLength(1);
      },
      { timeout: 3000 },
    );
    expect(pending[0]?.body.content).toContain("First");

    // Edit again while the first save is still in flight and wait past the
    // 2 s debounce: a second PATCH must not overlap the first.
    await act(async () => {
      useEditorStore.getState().editor?.commands.insertContent(" Second");
    });

    await new Promise((resolve) => {
      setTimeout(resolve, 2200);
    });
    expect(pending).toHaveLength(1);

    // Completing the first save does not mark "Saved"; it immediately
    // dispatches the queued save with the latest content.
    await act(async () => {
      hookOptions.current?.onSuccess?.();
      hookOptions.current?.onSettled?.();
    });

    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(pending).toHaveLength(2);
    expect(pending[1]?.body.content).toContain("First Second");

    await act(async () => {
      hookOptions.current?.onSuccess?.();
      hookOptions.current?.onSettled?.();
    });

    expect(screen.getByText("Saved")).toBeInTheDocument();
  }, 15_000);

  it("flushes a queued save after unmounting when the in-flight save settles", async () => {
    const pending: Array<MutateVars> = [];
    mutate.mockImplementation((vars: MutateVars) => {
      pending.push(vars);
    });

    const { unmount } = render(
      <EditorFormProvider post={{ ...defaultPost, postId: defaultPost.id }}>
        <EditorTipTap />
        <EditorSave />
      </EditorFormProvider>,
    );

    await waitFor(() => {
      expect(useEditorStore.getState().editor).toBeDefined();
    });

    await act(async () => {
      useEditorStore.getState().editor?.commands.insertContent("First");
    });

    await waitFor(
      () => {
        expect(pending).toHaveLength(1);
      },
      { timeout: 3000 },
    );

    await act(async () => {
      useEditorStore.getState().editor?.commands.insertContent(" Second");
    });

    // Unmounting flushes the debounced callback while save 1 is in flight,
    // queueing save 2. Discarding a different draft must not block save 2.
    unmount();
    useEditorStore.getState().setDiscardingDraftId("another-draft-id");
    expect(pending).toHaveLength(1);

    hookOptions.current?.onSuccess?.();
    hookOptions.current?.onSettled?.();

    expect(pending).toHaveLength(2);
    expect(pending[1]?.body.content).toContain("First Second");
  }, 10_000);
});
