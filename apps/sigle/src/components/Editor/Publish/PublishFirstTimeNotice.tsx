import { IconArchive, IconClock, IconSignature } from "@tabler/icons-react";
import { useState } from "react";
import { useFormContext } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import type { EditorPostFormData } from "../EditorFormProvider";

interface PublishFirstTimeNoticeProps {
  readonly onPublish: () => void;
  readonly onDismiss: () => void;
}

export const PublishFirstTimeNotice = ({
  onPublish,
  onDismiss,
}: PublishFirstTimeNoticeProps) => {
  const [isConfirmed, setIsConfirmed] = useState(false);
  const { formState } = useFormContext<EditorPostFormData>();

  return (
    <div className="space-y-4">
      <ol className="divide-y divide-border border-y border-border">
        <li className="flex items-start gap-3 py-3">
          <span
            aria-hidden
            className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-foreground"
          >
            <IconSignature size={16} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-foreground">
                1. Sign with your wallet
              </p>
              <Badge variant="secondary" className="font-mono text-xs">
                Free
              </Badge>
            </div>
            <p className="mt-0.5 text-xs/relaxed text-pretty text-muted-foreground">
              Your wallet will ask you to sign a message proving you wrote this
              story. No transaction, no gas fee, no crypto spent.
            </p>
          </div>
        </li>

        <li className="flex items-start gap-3 py-3">
          <span
            aria-hidden
            className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-accent"
          >
            <IconArchive size={16} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">
              2. Archived permanently on Arweave
            </p>
            <p className="mt-0.5 text-xs/relaxed text-pretty text-muted-foreground">
              Your story stays readable even if Sigle shuts down. You can{" "}
              <strong className="font-medium text-foreground">
                update or hide
              </strong>{" "}
              it on Sigle later, but{" "}
              <strong className="font-medium text-foreground">
                this version can never be deleted
              </strong>{" "}
              from Arweave.
            </p>
          </div>
        </li>

        <li className="flex items-start gap-3 py-3">
          <span
            aria-hidden
            className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-foreground"
          >
            <IconClock size={16} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">
              3. Timestamped on Bitcoin
            </p>
            <p className="mt-0.5 text-xs/relaxed text-pretty text-muted-foreground">
              Sigle automatically generates a free OpenTimestamps proof anchored
              to Bitcoin, proving when you published.
            </p>
          </div>
        </li>
      </ol>

      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-muted/50 p-3 select-none">
        <input
          type="checkbox"
          checked={isConfirmed}
          onChange={(event) => setIsConfirmed(event.target.checked)}
          className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary"
        />
        <span className="text-xs/relaxed text-pretty text-foreground">
          I understand this version will be publicly and permanently stored on
          Arweave.
        </span>
      </label>

      <DialogFooter className="sm:items-center sm:justify-between">
        <span className="font-mono text-xs text-muted-foreground">
          Step 2 of 2
        </span>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            disabled={formState.isSubmitting}
            onClick={onDismiss}
          >
            Keep as draft
          </Button>
          <Button
            type="button"
            disabled={!isConfirmed || formState.isSubmitting}
            loading={formState.isSubmitting}
            onClick={onPublish}
          >
            Sign &amp; publish
          </Button>
        </div>
      </DialogFooter>
    </div>
  );
};
