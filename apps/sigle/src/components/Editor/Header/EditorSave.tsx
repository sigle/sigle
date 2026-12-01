import { IconAlertCircle } from "@tabler/icons-react";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { sigleApiClient } from "@/lib/sigle";
import type { EditorPostFormData } from "../EditorFormProvider";
import { useEditorStore } from "../store";

const saveStateLabels = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
};

// Browsers reject keepalive requests above a 64 KiB in-flight quota, so we keep
// a margin. Larger drafts are sent as a normal request while the
// `beforeunload` prompt keeps the page open.
const KEEPALIVE_MAX_BYTES = 60 * 1024;

export const EditorSave = () => {
  const params = useParams<{ postId: string }>();
  const postId = params.postId;
  const searchParams = useSearchParams();
  const forceSave = searchParams.get("forceSave") === "true";

  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "error" | "saved"
  >("idle");

  const [saveError, setSaveError] = useState<string | null>(null);

  // Incremented on every change, so a save can tell whether it is the latest.
  const changeCountRef = useRef(0);
  // True while the save is dispatched because the writer is leaving the page.
  const leavingRef = useRef(false);
  // Tracks whether `isDiscarding` previously cancelled a pending save.
  const wasDiscardingRef = useRef(false);
  // Stays true across unmount after a successful discard even once the global
  // store resets `isDiscarding` back to false.
  const discardedRef = useRef(false);
  // Serializes PATCH requests per draft so an older slow write cannot commit
  // after a newer one and overwrite newer content on the server.
  const inFlightRef = useRef(false);
  const needsResaveRef = useRef(false);
  const mountedRef = useRef(true);
  const inFlightSaveCountRef = useRef(0);
  const dispatchSaveRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const { watch, getValues } = useFormContext<EditorPostFormData>();

  const { mutate: updatePost } = sigleApiClient.useMutation(
    "patch",
    "/api/drafts/{draftId}",
    {
      // Hook-level callbacks run even after `EditorSave` unmounts during SPA
      // navigation, so a queued follow-up save still flushes once the
      // in-flight request settles.
      onSuccess: () => {
        if (
          mountedRef.current &&
          inFlightSaveCountRef.current === changeCountRef.current &&
          !needsResaveRef.current
        ) {
          setSaveState("saved");
        }
      },
      onError: (error: { message: string }) => {
        if (
          mountedRef.current &&
          inFlightSaveCountRef.current === changeCountRef.current &&
          !needsResaveRef.current
        ) {
          // A 409 explains why the draft cannot be saved right now, such as
          // a publish in progress.
          setSaveError(error.message);
          setSaveState("error");
        }
      },
      onSettled: () => {
        inFlightRef.current = false;

        if (
          needsResaveRef.current &&
          !discardedRef.current &&
          useEditorStore.getState().discardingDraftId !== postId
        ) {
          needsResaveRef.current = false;
          dispatchSaveRef.current?.();
        }
      },
    },
  );

  const editor = useEditorStore((state) => state.editor);
  const isDiscarding = useEditorStore(
    (state) => state.discardingDraftId === postId,
  );

  const onAutoSave = useDebouncedCallback(
    () => {
      const dispatchSave = () => {
        if (
          !editor ||
          discardedRef.current ||
          useEditorStore.getState().discardingDraftId === postId
        ) {
          return;
        }

        if (inFlightRef.current) {
          needsResaveRef.current = true;
          return;
        }

        inFlightRef.current = true;
        needsResaveRef.current = false;
        inFlightSaveCountRef.current = changeCountRef.current;

        const values = getValues();

        const body = {
          title: values.title,
          content: values.content,
          metaTitle: values.metaTitle || null,
          metaDescription: values.metaDescription || null,
          coverImage: values.coverImage || null,
          tags: values.tags ?? [],
          canonicalUri: values.canonicalUri || null,
          contentWarning: values.contentWarning ?? null,
        };

        const keepalive =
          (leavingRef.current || document.visibilityState === "hidden") &&
          new Blob([JSON.stringify(body)]).size <= KEEPALIVE_MAX_BYTES;

        updatePost({
          params: {
            path: {
              draftId: postId,
            },
          },
          body,
          keepalive,
        });
      };

      dispatchSaveRef.current = dispatchSave;
      dispatchSave();
    },
    2000,
    [editor],
  );

  // Force save the post on mount if forceSave is true
  useEffect(() => {
    if (forceSave && editor) {
      changeCountRef.current += 1;
      // The effect starts a save, which the state shows.
      // oxlint-disable-next-line react/set-state-in-effect
      setSaveState("saving");
      onAutoSave();
    }
  }, [forceSave, editor, onAutoSave]);

  useEffect(() => {
    if (isDiscarding) {
      discardedRef.current = true;
      wasDiscardingRef.current = true;
      needsResaveRef.current = false;
      onAutoSave.cancel();
      return;
    }

    if (wasDiscardingRef.current) {
      discardedRef.current = false;
      wasDiscardingRef.current = false;
      // Discard failed while a save was pending: schedule a save with the
      // current form values so the draft isn't left stuck in "saving".
      if (saveState === "saving") {
        onAutoSave();
      }
    }
  }, [isDiscarding, saveState, onAutoSave]);

  // When the form is changing, we start a timer to save the post
  // We wait for the editor to be ready before listening to changes
  useEffect(() => {
    if (!editor) {
      return;
    }

    const subscription = watch(() => {
      if (useEditorStore.getState().discardingDraftId === postId) {
        return;
      }
      changeCountRef.current += 1;
      setSaveState("saving");
      onAutoSave();
    });

    return () => subscription.unsubscribe();
  }, [watch, editor, onAutoSave, postId]);

  // Without this, the last 2 seconds of edits would be lost when the tab closes.
  // The guard covers both a pending save and a failed one, whose changes the
  // server doesn't have.
  useEffect(() => {
    if (isDiscarding || (saveState !== "saving" && saveState !== "error")) {
      return;
    }

    // `flush()` runs the save synchronously, so the flag covers exactly that
    // dispatch.
    const flushOnLeave = () => {
      leavingRef.current = true;

      try {
        // A failed save has nothing scheduled, so schedule a retry with the
        // current values for `flush()` to dispatch.
        if (saveState === "error") {
          onAutoSave();
        }
        onAutoSave.flush();
      } finally {
        leavingRef.current = false;
      }
    };

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      flushOnLeave();
      event.preventDefault();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushOnLeave();
      }
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isDiscarding, saveState, onAutoSave]);

  if (saveState === "error") {
    return (
      <p
        role="alert"
        className="flex min-w-0 items-center gap-1.5 text-sm text-destructive"
      >
        <IconAlertCircle size={14} className="shrink-0" />
        <span className="truncate">
          {saveError ?? "Error saving, please try again"}
        </span>
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground">
      {saveStateLabels[saveState]}
    </p>
  );
};
