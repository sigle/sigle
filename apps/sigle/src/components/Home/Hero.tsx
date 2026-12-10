"use client";

import { IconArrowUpRight, IconCircleCheck } from "@tabler/icons-react";
import { appConfig } from "@/config";
import { useStacksLogin } from "@/hooks/useStacksLogin";
import { useSession } from "@/lib/auth-hooks";
import { Routes } from "@/lib/routes";
import { NextLink } from "../Shared/NextLink";
import { Button, buttonVariants } from "../ui/button";

const PROOFS = [
  "Signed by your wallet",
  "Stored on Arweave",
  "Timestamped on Bitcoin · Block #925,117",
];

/** A post as readers see it, with its proofs, to show the product. */
const PostPreview = () => (
  <div className="rounded-xl border border-border bg-background p-6 shadow-sm md:p-8">
    <p className="font-mono text-xs text-muted-foreground">
      sigle.io/writer.btc
    </p>
    <p className="mt-3 headline text-3xl text-balance">
      Notes on digital permanence
    </p>
    <p className="mt-3 text-sm text-muted-foreground">
      Nov 22, 2026 · 4 min read
    </p>
    <p className="mt-5 text-sm/relaxed text-pretty text-muted-foreground">
      Every Web2 platform eventually changes the rules or shuts down. You wrote
      it — you should actually own it, forever.
    </p>
    <ul className="mt-6 space-y-2 border-t border-border pt-4 text-sm">
      {PROOFS.map((proof) => (
        <li key={proof} className="flex items-center gap-2">
          <IconCircleCheck
            size={16}
            className="shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          {proof}
        </li>
      ))}
    </ul>
  </div>
);

export const HomeHero = () => {
  const { login } = useStacksLogin();
  const { data: session } = useSession();

  return (
    <section className="mx-auto grid max-w-5xl items-center gap-12 px-4 py-16 md:grid-cols-2 md:py-24">
      <div>
        <h1 className="headline text-4xl text-balance md:text-5xl">
          Web3 writing platform for Web3 writers
        </h1>
        <p className="mt-5 text-pretty text-muted-foreground">
          Open-source blogging for Web3 creators, crypto analysts, builders and
          more. Publish permanently under your .btc name — no lock-in, and
          nobody can alter or erase your work.
        </p>

        <div className="mt-8">
          {!session ? (
            <>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <Button size="lg" className="h-11 px-5" onClick={login}>
                  Start writing — it&apos;s free
                </Button>
                <a
                  href={`${appConfig.docsUrl}/permanence/how-sigle-works`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                >
                  How it works
                  <IconArrowUpRight size={14} aria-hidden="true" />
                </a>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">
                Sign in with Leather or Xverse ·{" "}
                <span className="whitespace-nowrap">
                  No passwords, no gas fees.
                </span>
              </p>
            </>
          ) : (
            <NextLink
              href={Routes.dashboard()}
              className={buttonVariants({ size: "lg", className: "h-11 px-5" })}
            >
              Go to dashboard
            </NextLink>
          )}
        </div>
      </div>

      <PostPreview />
    </section>
  );
};
