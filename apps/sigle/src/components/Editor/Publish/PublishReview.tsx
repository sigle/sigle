import { IconAlertCircle, IconClock } from "@tabler/icons-react";
import { usePostHog } from "posthog-js/react";
import { useEffect, useState } from "react";
import { useFormContext } from "react-hook-form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { sigleApiClient } from "@/lib/sigle";
import type { EditorPostFormData } from "../EditorFormProvider";
import { PublishReviewGeneral } from "./ReviewGeneral";

interface PublishReviewProps {
  readonly isFirstPublish?: boolean;
  readonly isLoadingFirstPublish?: boolean;
  readonly onPublish: () => void;
}

export const PublishReview = ({
  isFirstPublish = false,
  isLoadingFirstPublish = false,
  onPublish,
}: PublishReviewProps) => {
  const [isFormValid, setIsFormValid] = useState<
    | {
        valid: false;
        title?: string;
        content?: string;
        metaTitle?: string;
        metaDescription?: string;
        coverImage?: string;
      }
    | "loading"
    | { valid: true }
  >("loading");

  const { handleSubmit, formState, watch } =
    useFormContext<EditorPostFormData>();

  const type = watch("type");

  // Fetched by `PublishDialog`, which shows `PublishLimitReached` instead of
  // this review once the limit is reached.
  const { data: limits } = sigleApiClient.useQuery("get", "/api/me/limits", {});
  const { data: me } = sigleApiClient.useQuery("get", "/api/me", {});

  const publishLimit = limits?.publish;

  // Warns a free user before they use their last publish of the window.
  const isLastFreePublish =
    me?.plan === "free" &&
    publishLimit !== undefined &&
    publishLimit.limit - publishLimit.used === 1;

  const posthog = usePostHog();

  // Reported like the `UpgradeDialog` prompts, with their trigger.
  useEffect(() => {
    if (isLastFreePublish) {
      posthog.capture("upgrade_prompt_viewed", {
        trigger: "publish_limit_warning",
      });
    }
  }, [posthog, isLastFreePublish]);

  // Validate form on mount so we can show the various error messages in the callout
  // and disable the publish button
  useEffect(() => {
    void handleSubmit(
      async () => {
        setIsFormValid({ valid: true });
      },
      (errors) => {
        setIsFormValid({
          valid: false,
          title: errors.title?.message,
          content: errors.content?.message,
          metaTitle: errors.metaTitle?.message,
          metaDescription: errors.metaDescription?.message,
          coverImage: errors.coverImage?.message,
        });
      },
    )();
    // oxlint-disable-next-line exhaustive-deps
  }, []);

  return (
    <div className="space-y-4">
      {isFormValid !== "loading" && !isFormValid.valid ? (
        <Alert variant="destructive">
          <IconAlertCircle size={16} />
          <AlertTitle>Please fix all errors before publishing</AlertTitle>
          <AlertDescription>
            <ul className="list-inside list-disc">
              {isFormValid.title ? <li>Title: {isFormValid.title}</li> : null}
              {isFormValid.content ? (
                <li>Content: {isFormValid.content}</li>
              ) : null}
              {isFormValid.metaTitle ? (
                <li>Meta title: {isFormValid.metaTitle}</li>
              ) : null}
              {isFormValid.metaDescription ? (
                <li>Meta description: {isFormValid.metaDescription}</li>
              ) : null}
              {isFormValid.coverImage ? (
                <li>Cover image: {isFormValid.coverImage}</li>
              ) : null}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {isLastFreePublish ? (
        <p className="flex gap-2 text-sm text-pretty text-muted-foreground">
          <IconClock size={16} className="mt-0.5 shrink-0" />
          <span>
            This is your last free publish for today.{" "}
            <a
              // A new tab keeps this draft and the dialog open.
              href="/dashboard/plan"
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline underline-offset-4"
              onClick={() => {
                posthog.capture("upgrade_prompt_clicked", {
                  trigger: "publish_limit_warning",
                });
              }}
            >
              Publish more each day with Pro
            </a>
            .
          </span>
        </p>
      ) : null}

      <PublishReviewGeneral />

      {!isFirstPublish ? (
        <p className="text-xs/relaxed text-pretty text-muted-foreground">
          {type === "draft"
            ? "Published stories are permanent on Arweave. You can update or hide this one later, but this version stays in the archive."
            : "The previous version stays in the Arweave archive."}
        </p>
      ) : null}

      <DialogFooter
        className={
          isFirstPublish ? "sm:items-center sm:justify-between" : undefined
        }
      >
        {isFirstPublish ? (
          <span className="font-mono text-xs text-muted-foreground">
            Step 1 of 2
          </span>
        ) : null}

        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <DialogClose
            render={
              <Button
                type="button"
                variant="outline"
                disabled={formState.isSubmitting}
              >
                Cancel
              </Button>
            }
          />

          <Button
            disabled={
              isFormValid === "loading" ||
              !isFormValid.valid ||
              isLoadingFirstPublish ||
              formState.isSubmitting
            }
            loading={formState.isSubmitting}
            onClick={onPublish}
          >
            {isFirstPublish
              ? "Continue"
              : type === "draft"
                ? "Sign & publish"
                : "Sign & update"}
          </Button>
        </div>
      </DialogFooter>
    </div>
  );
};
