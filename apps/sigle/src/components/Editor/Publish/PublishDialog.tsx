"use client";

import type { paths } from "@sigle/sdk";
import { canonicalizeJson, createPostSigningData } from "@sigle/sdk";
import { publicKeyToAddress } from "@stacks/transactions";
import { IconArrowLeft, IconRefresh } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { Result } from "better-result";
import { useRouter } from "next/navigation";
import { usePostHog } from "posthog-js/react";
import { useEffect, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";
import { MultiStep } from "@/components/Shared/MultiStep";
import { useMultiStep } from "@/components/Shared/MultiStepToast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { env } from "@/env";
import { formatPublishSize, PUBLISH_MAX_BYTES } from "@/lib/plans";
import { Routes } from "@/lib/routes";
import { sigleApiClient } from "@/lib/sigle";
import { formatReadableAddress } from "@/lib/stacks";
import { getErrorMessage } from "@/lib/utils";
import type { EditorPostFormData } from "../EditorFormProvider";
import { hasPendingImageUploads } from "../extensions/Image";
import { useEditorStore } from "../store";
import { generateSigleMetadataFromForm } from "../utils";
import { PublishFirstTimeNotice } from "./PublishFirstTimeNotice";
import { PublishLimitReached } from "./PublishLimitReached";
import { PublishReview } from "./PublishReview";
import { waitForPublishCompletion } from "./wait-for-publish-completion";

type PublishDialogStep = "review" | "first-publish" | "publishing";

interface PublishDialogProps {
  postId: string;
  /** The draft's publish status when the editor loaded it. */
  publishStatus?: paths["/api/drafts/{draftId}"]["get"]["responses"][200]["content"]["application/json"]["publishStatus"];
  /** Whether the underlying published post is hidden from public pages. */
  postHidden?: boolean;
}

export const PublishDialog = ({
  postId,
  publishStatus,
  postHidden = false,
}: PublishDialogProps) => {
  const posthog = usePostHog();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { handleSubmit, watch } = useFormContext<EditorPostFormData>();
  const type = watch("type");
  const editor = useEditorStore((state) => state.editor);
  const publishOpen = useEditorStore((state) => state.publishOpen);
  const setPublishOpen = useEditorStore((state) => state.setPublishOpen);
  // A draft reopened while its publish runs on the server: show its progress
  // instead of an editor whose saves are refused until it finishes.
  const isPublishInProgress =
    publishStatus === "pending" || publishStatus === "processing";
  const [step, setStep] = useState<PublishDialogStep>(
    isPublishInProgress ? "publishing" : "review",
  );
  const isPublishing = step === "publishing";

  const { mutateAsync: publishDraft } = sigleApiClient.useMutation(
    "post",
    "/api/drafts/{draftId}/publish",
  );

  // Refetched each time the dialog opens. The server enforces the limit, this
  // only saves the user a wallet signature that would be rejected. Also
  // refetched on focus, so upgrading to Pro in another tab unlocks publishing.
  // Shared with `PublishReview`.
  const { data: limits } = sigleApiClient.useQuery(
    "get",
    "/api/me/limits",
    {},
    { refetchOnWindowFocus: true },
  );
  const { data: me } = sigleApiClient.useQuery(
    "get",
    "/api/me",
    {},
    { refetchOnWindowFocus: true },
  );
  const {
    data: myPosts,
    isPending: isMyPostsPending,
    isError: isMyPostsError,
  } = sigleApiClient.useQuery(
    "get",
    "/api/me/posts",
    { params: { query: { limit: 1 } } },
    { enabled: type === "draft" },
  );

  const publishLimit = limits?.publish;
  const isPublishLimitReached =
    publishLimit !== undefined && publishLimit.used >= publishLimit.limit;

  // First-time publishers (no published stories yet, including hidden ones)
  // see a one-time permanence and wallet-signing overview before signing.
  // If the post-count check fails, fail safe and show the permanence step
  // rather than silently skipping it or blocking publishing.
  const isFirstPublish =
    type === "draft" && (myPosts?.total === 0 || isMyPostsError);

  const { steps, start, completeStep, setStepLoading, setStepError, reset } =
    useMultiStep({
      steps: [
        { id: "preparing", title: "Preparing metadata & cover image" },
        { id: "signature", title: "Signing with Stacks wallet" },
        { id: "arweave", title: "Uploading data to Arweave" },
      ] as const,
    });

  // Set once the server accepted the signed metadata (202): from then on the
  // publish runs on the server, and the dialog only follows its status.
  const acceptedRef = useRef(false);
  const pollingRef = useRef<AbortController | null>(null);
  const resumedRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pollingRef.current?.abort();
      // A remount (React strict mode) must resume the publish again.
      resumedRef.current = false;
    };
  }, []);

  const hasError = steps.some((step) => step.status === "error");

  const isSignaturePending =
    steps.find((s) => s.id === "signature")?.status === "pending";

  const followPublish = async () => {
    pollingRef.current?.abort();
    const controller = new AbortController();
    pollingRef.current = controller;

    const completion = await waitForPublishCompletion(postId, {
      signal: controller.signal,
    });

    // Cancelled because the dialog is gone or a newer poll took over.
    if (
      controller.signal.aborted ||
      (completion.isErr() && "cancelled" in completion.error)
    ) {
      return;
    }

    if (completion.isErr()) {
      // The server gave up on this publish, so Retry has to sign and submit
      // again. Network errors and timeouts keep following it: the publish may
      // still be running.
      if ("failed" in completion.error) {
        acceptedRef.current = false;
      }

      posthog.capture("post_publish_error", {
        postId,
        error: completion.error,
      });
      setStepError("arweave", completion.error.message);

      return;
    }

    completeStep("arweave");

    const { postId: targetPostId, arweaveTxId } = completion.value;
    posthog.capture("post_publish_success", {
      postId: targetPostId,
      arweaveId: arweaveTxId,
    });

    // Invalidate post, dashboard, and draft queries so the post page and lists
    // reflect the new revision immediately instead of serving cached data.
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: sigleApiClient.queryOptions("get", "/api/posts/{postId}", {
          params: { path: { postId: targetPostId } },
          cache: "no-cache",
        }).queryKey,
      }),
      queryClient.invalidateQueries({
        queryKey: ["get", "/api/posts"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["get", "/api/me/posts"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["get", "/api/drafts"],
      }),
    ]);

    // wait 1s for a better UX
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });

    if (controller.signal.aborted) {
      return;
    }

    setPublishOpen(false);

    if (postHidden) {
      toast("Story updated");
      router.push("/dashboard/published");
      return;
    }

    router.push(
      Routes.post(
        { postId: targetPostId },
        {
          search:
            type === "published" ? { updated: true } : { published: true },
        },
      ),
    );
  };

  const onSubmit = () => {
    void handleSubmit(
      async (data) => {
        acceptedRef.current = false;

        // Wait for uploads instead of publishing without them: an image still
        // uploading is left out of the content, and a new cover isn't set yet.
        if (
          (editor && hasPendingImageUploads(editor.state.doc)) ||
          useEditorStore.getState().isCoverUploading
        ) {
          posthog.capture("post_publish_images_uploading_error", { postId });
          toast.error("Images still uploading", {
            description:
              "Please wait for all images to finish uploading before publishing",
          });

          return;
        }

        setStep("publishing");
        start();

        posthog.capture("post_publish_start", {
          postId,
        });

        // The address of the account, the one it logged in with. The wallet
        // may sign with another of its accounts, checked after signing.
        const author = me?.address;

        if (author === undefined) {
          posthog.capture("post_publish_account_missing_error", { postId });
          setStepError(
            "preparing",
            "Your account isn't loaded yet. Try again in a moment.",
          );

          return;
        }

        let metadata;

        try {
          metadata = generateSigleMetadataFromForm({
            postId,
            author,
            post: data,
          });
        } catch (error) {
          posthog.captureException(error, { postId });

          const errorMessage =
            error instanceof Error
              ? error.message
              : "Failed to prepare post metadata";

          // An `Error` serializes to `{}`, so PostHog gets its message.
          posthog.capture("post_publish_metadata_preparation_error", {
            postId,
            error: errorMessage,
          });

          setStepError("preparing", errorMessage);

          return;
        }

        // The server refuses a post over the size limit of the plan, checked
        // here so the wallet doesn't sign a publish that would be refused. The
        // size is the one of the JSON the server uploads, with an RSV
        // signature of 130 hex characters.
        const size = new TextEncoder().encode(
          canonicalizeJson({ ...metadata, signature: "0".repeat(130) }),
        ).length;

        if (limits !== undefined && size > limits.publishMaxBytes) {
          posthog.capture("post_publish_size_limit_error", {
            postId,
            size,
            limit: limits.publishMaxBytes,
          });

          setStepError(
            "preparing",
            `This post is ${formatPublishSize(size)}, over the ${formatPublishSize(limits.publishMaxBytes)} limit of your plan. ${
              me?.plan === "free"
                ? `Shorten it, or upgrade to Pro to publish posts up to ${formatPublishSize(PUBLISH_MAX_BYTES.pro)}.`
                : "Shorten it to publish it."
            }`,
          );

          return;
        }

        completeStep("preparing");

        let signature: string;
        let signer: string;

        try {
          const { domain, message } = createPostSigningData(metadata, {
            network: env.NEXT_PUBLIC_STACKS_ENV,
          });

          // Imported on publish, so the editor's server render and first
          // load skip the wallet SDK.
          const { request } = await import("@stacks/connect");

          // The user may leave the editor while the SDK downloads, and the
          // wallet must not open on the page they went to.
          if (!mountedRef.current) {
            return;
          }

          const response = await request("stx_signStructuredMessage", {
            domain,
            message,
          });

          signature = response.signature;
          signer = publicKeyToAddress(
            response.publicKey,
            env.NEXT_PUBLIC_STACKS_ENV,
          );
        } catch (error) {
          posthog.capture("post_publish_sign_message_error", {
            postId,
            error: error instanceof Error ? error.message : String(error),
          });
          setStepError(
            "signature",
            "Wallet signature request was cancelled or failed.",
          );

          return;
        }

        // The author must be the account that signs the post.
        if (signer !== author) {
          posthog.capture("post_publish_signer_mismatch_error", { postId });
          setStepError(
            "signature",
            `Your wallet signed with another account. Switch it to ${formatReadableAddress(author)} and publish again.`,
          );

          return;
        }

        completeStep("signature");

        const publishResult = await publishDraft({
          params: {
            path: {
              draftId: postId,
            },
          },
          body: {
            // The API only accepts signed metadata.
            metadata: { ...metadata, signature },
          },
        })
          .then((result) => Result.ok(result))
          .catch((error: unknown) => Result.err(getErrorMessage(error)));

        if (publishResult.isErr()) {
          posthog.capture("post_publish_start_error", {
            postId,
            error: publishResult.error,
          });
          setStepError(
            "arweave",
            publishResult.error || "Failed to start publishing",
          );

          return;
        }

        // The dialog closed while the request was pending: the publish runs on the
        // server and reopening the draft resumes it, so don't poll or navigate from here.
        if (!mountedRef.current) {
          return;
        }

        acceptedRef.current = true;
        await followPublish();
      },
      (errors) => {
        toast.error("Error publishing", {
          description: "Please check the form for errors",
        });
      },
    )();
  };

  const onRetry = () => {
    if (acceptedRef.current) {
      setStepLoading("arweave");
      void followPublish();
      return;
    }

    onSubmit();
  };

  // Follow a publish already running on the server, see `isPublishInProgress`.
  useEffect(() => {
    if (resumedRef.current || acceptedRef.current || !isPublishInProgress) {
      return;
    }

    resumedRef.current = true;
    acceptedRef.current = true;
    // Sync a publish that started outside this dialog, reported by the draft query.
    setStep("publishing");
    setPublishOpen(true);
    start();
    completeStep("preparing");
    completeStep("signature");
    void followPublish();
    // oxlint-disable-next-line exhaustive-deps
  }, [isPublishInProgress]);

  const handleReviewAction = () => {
    // Wait until the post-count query settles (including when paused offline)
    // so an unresolved count cannot bypass the permanence acknowledgment.
    if (type === "draft" && isMyPostsPending) {
      return;
    }

    if (isFirstPublish) {
      posthog.capture("first_publish_explainer_viewed", { postId });
      setStep("first-publish");
      return;
    }

    onSubmit();
  };

  const handleFirstPublishConfirm = () => {
    posthog.capture("first_publish_explainer_confirmed", { postId });
    onSubmit();
  };

  const handleFirstPublishDismiss = () => {
    posthog.capture("first_publish_explainer_dismissed", { postId });
    setStep("review");
    setPublishOpen(false);
  };

  const handleBackToReview = () => {
    setStep("review");
    reset();
  };

  const onOpenChange = (open: boolean) => {
    if (isPublishing) {
      return;
    }

    if (!open && step === "first-publish") {
      posthog.capture("first_publish_explainer_dismissed", { postId });
    }

    if (!open) {
      setStep("review");
    }

    setPublishOpen(open);
  };

  return (
    <Dialog open={publishOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        {!isPublishing && isPublishLimitReached && me ? (
          <PublishLimitReached plan={me.plan} />
        ) : (
          <>
            <DialogHeader>
              {step === "first-publish" ? (
                <button
                  type="button"
                  onClick={() => setStep("review")}
                  className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  <IconArrowLeft size={14} aria-hidden />
                  Back to review
                </button>
              ) : null}
              <DialogTitle className="headline text-2xl/tight">
                {step === "publishing"
                  ? type === "draft"
                    ? "Publishing your story"
                    : "Updating your story"
                  : step === "first-publish"
                    ? "Publishing your first story"
                    : type === "draft"
                      ? "Ready to publish?"
                      : "Publish an update?"}
              </DialogTitle>
              <DialogDescription>
                {step === "publishing"
                  ? hasError
                    ? "Something went wrong. You can retry or go back to the review."
                    : "Keep this window open until it's done."
                  : step === "first-publish"
                    ? "Publishing on Sigle works a little differently from traditional blogs. Here's what happens next:"
                    : isFirstPublish
                      ? "Review your story details before publishing."
                      : "Your wallet signs the story, then it's archived on Arweave and timestamped on Bitcoin."}
              </DialogDescription>
            </DialogHeader>

            {step === "review" ? (
              <PublishReview
                isFirstPublish={isFirstPublish}
                isLoadingFirstPublish={type === "draft" && isMyPostsPending}
                onPublish={handleReviewAction}
              />
            ) : step === "first-publish" ? (
              <PublishFirstTimeNotice
                onPublish={handleFirstPublishConfirm}
                onDismiss={handleFirstPublishDismiss}
              />
            ) : (
              <div className="space-y-4 py-2">
                <MultiStep steps={steps} />

                {isSignaturePending && !hasError && (
                  <div className="flex items-start gap-3 border-y border-border py-3 text-sm">
                    <span className="relative mt-1.5 flex size-2 shrink-0">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-foreground opacity-50" />
                      <span className="relative inline-flex size-2 rounded-full bg-foreground" />
                    </span>
                    <div>
                      <p>Approve the signature request in your wallet.</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Free message signature — no transaction or gas fee.
                      </p>
                    </div>
                  </div>
                )}

                {hasError && (
                  <div className="mt-4 flex items-center justify-end gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleBackToReview}
                    >
                      <IconArrowLeft size={14} />
                      Back to review
                    </Button>
                    <Button type="button" size="sm" onClick={onRetry}>
                      <IconRefresh size={14} />
                      Retry
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
