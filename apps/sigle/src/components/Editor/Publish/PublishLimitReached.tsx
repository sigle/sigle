import { IconCheck, IconExternalLink } from "@tabler/icons-react";
import { addDays, formatRelative, isSameDay } from "date-fns";
import { usePostHog } from "posthog-js/react";
import { useEffect, useState } from "react";
import { ProBadge } from "@/components/Shared/UpgradeDialog";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { sigleApiClient } from "@/lib/sigle";

/** What Pro adds, without the Pro publish limit, which may change. */
const PRO_FEATURES = [
  "Publish more each day",
  "Upload images and cover images",
  "Verified Explorer Guild badge",
  "Early access to new features",
];

interface PublishLimitReachedProps {
  plan: "free" | "pro";
}

/**
 * Shown in the publish dialog in place of the review once the daily publish
 * limit is reached. Offers Pro to free users. The draft is saved, so they can
 * come back to it.
 */
export const PublishLimitReached = ({ plan }: PublishLimitReachedProps) => {
  const posthog = usePostHog();

  // Read here so it is refetched each time the dialog opens on this screen,
  // as `PublishReview` does: once the window resets, the dialog shows the
  // review again.
  const { data: limits } = sigleApiClient.useQuery("get", "/api/me/limits", {});
  const resetsAt = limits?.publish.resetsAt ?? null;
  const isFree = plan === "free";

  // Reported like the `UpgradeDialog` prompts, with their trigger.
  useEffect(() => {
    if (isFree) {
      posthog.capture("upgrade_prompt_viewed", { trigger: "publish_limit" });
    }
  }, [posthog, isFree]);

  // The time the screen opened, a stable render input.
  const [now] = useState(() => new Date());

  // "today at 3:12 PM" or "tomorrow at 10:41 AM": the window is 24 hours.
  const when = resetsAt === null ? "later" : formatRelative(resetsAt, now);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="headline text-2xl/tight">
          {isFree
            ? "You've used today's free publish"
            : "You've reached today's publish limit"}
        </DialogTitle>
        <DialogDescription className="text-pretty">
          {isFree
            ? `Your story is saved. Publish it ${when}, or right now with Pro.`
            : `Your story is saved. Publish it ${when}.`}
        </DialogDescription>
      </DialogHeader>

      {isFree ? (
        <div className="space-y-3 rounded-xl border border-border bg-secondary/40 p-4">
          <div>
            <h3 className="flex items-center gap-2">
              <span className="headline text-xl">Publish now with Pro</span>
              <ProBadge />
            </h3>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Unlocked by holding an Explorer Guild NFT.
            </p>
          </div>
          <ul className="space-y-1.5 text-sm">
            {PRO_FEATURES.map((feature) => (
              <li key={feature} className="flex items-center gap-2">
                <IconCheck
                  size={16}
                  className="shrink-0 text-muted-foreground"
                />
                {feature}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          {resetsAt !== null && isSameDay(resetsAt, addDays(now, 1))
            ? "Publish tomorrow"
            : "Publish later"}
        </DialogClose>
        {isFree ? (
          <Button
            nativeButton={false}
            render={
              // A new tab keeps this draft and the dialog open. Coming back
              // refetches the limits, which shows the review once on Pro.
              <a href="/dashboard/plan" target="_blank" rel="noreferrer" />
            }
            onClick={() => {
              posthog.capture("upgrade_prompt_clicked", {
                trigger: "publish_limit",
              });
            }}
          >
            Get Pro
            <IconExternalLink size={16} />
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
};
