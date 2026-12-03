"use client";

import {
  IconAlertCircle,
  IconArrowLeft,
  IconCheck,
  IconCircleCheck,
  IconExternalLink,
  IconKey,
  IconRefresh,
  IconShieldCheck,
} from "@tabler/icons-react";
import { usePostHog } from "posthog-js/react";
import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useStacksLogin } from "@/hooks/useStacksLogin";
import { formatReadableAddress } from "@/lib/stacks";
import {
  CONNECT_AFTER_RELOAD_KEY,
  hasInstalledStacksWallet,
  useConnectWalletStore,
} from "./connect-wallet-store";

interface WalletOption {
  readonly id: "leather" | "xverse";
  readonly name: string;
  readonly monogram: string;
  readonly description: string;
  readonly href: string;
  readonly isRecommended?: boolean;
}

const WALLET_OPTIONS: ReadonlyArray<WalletOption> = [
  {
    id: "leather",
    name: "Leather",
    monogram: "L",
    description: "Open-source browser extension · Desktop",
    href: "https://leather.io/",
    isRecommended: true,
  },
  {
    id: "xverse",
    name: "Xverse",
    monogram: "X",
    description: "Browser extension & mobile app · iOS / Android",
    href: "https://www.xverse.app/",
  },
];

const REASSURANCE_POINTS = [
  {
    title: "Free, no crypto needed",
    description:
      "Signing in and publishing only ask you to sign a message, with zero fees or tokens required.",
    icon: IconCircleCheck,
  },
  {
    title: "You own your identity",
    description:
      "Every published story is cryptographically signed by you and archived permanently on Arweave.",
    icon: IconShieldCheck,
  },
] as const;

export const ConnectWalletDialog = () => {
  const posthog = usePostHog();
  const view = useConnectWalletStore((state) => state.view);
  const openIntro = useConnectWalletStore((state) => state.openIntro);
  const openInstall = useConnectWalletStore((state) => state.openInstall);
  const close = useConnectWalletStore((state) => state.close);
  const { connectWithWallet, signMessage } = useStacksLogin();

  useEffect(() => {
    const consumeConnectAfterReload = (): boolean => {
      try {
        const shouldConnect =
          window.sessionStorage.getItem(CONNECT_AFTER_RELOAD_KEY) === "1";
        if (shouldConnect) {
          window.sessionStorage.removeItem(CONNECT_AFTER_RELOAD_KEY);
        }

        return shouldConnect;
      } catch {
        return false;
      }
    };

    if (!consumeConnectAfterReload()) {
      return;
    }

    if (hasInstalledStacksWallet()) {
      void connectWithWallet();
    } else {
      openInstall();
    }
  }, [connectWithWallet, openInstall]);

  const handleRefreshAndConnect = () => {
    if (hasInstalledStacksWallet()) {
      void connectWithWallet();

      return;
    }

    try {
      window.sessionStorage.setItem(CONNECT_AFTER_RELOAD_KEY, "1");
    } catch {
      // Ignore storage errors and still reload so the extension can inject.
    }

    window.location.reload();
  };

  return (
    <Dialog
      open={view.step !== "closed"}
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <DialogContent className="gap-5 p-6 sm:max-w-md">
        {view.step === "intro" ? (
          <>
            <DialogHeader className="gap-2.5 pr-6">
              <div className="mb-0.5 inline-flex size-9 items-center justify-center rounded-lg border border-border bg-muted text-foreground">
                <IconKey size={18} aria-hidden />
              </div>
              <DialogTitle className="headline text-2xl/tight">
                Sign in with a Stacks wallet
              </DialogTitle>
              <DialogDescription className="text-pretty">
                Sigle uses a wallet instead of an email and password. It proves
                your posts are yours, with no platform lock-in.
              </DialogDescription>
            </DialogHeader>

            <ul className="space-y-3 border-y border-border py-4">
              {REASSURANCE_POINTS.map(({ title, description, icon: Icon }) => (
                <li key={title} className="flex items-start gap-3">
                  <Icon
                    size={18}
                    className="mt-0.5 shrink-0 text-accent"
                    aria-hidden
                  />
                  <div>
                    <p className="font-medium text-foreground">{title}</p>
                    <p className="mt-0.5 text-xs text-pretty text-muted-foreground">
                      {description}
                    </p>
                  </div>
                </li>
              ))}
            </ul>

            <div className="space-y-2.5">
              <Button size="lg" className="w-full" onClick={openInstall}>
                Get a free Stacks wallet
              </Button>
              <Button
                variant="outline"
                size="lg"
                className="w-full"
                onClick={() => {
                  void connectWithWallet();
                }}
              >
                I already have a wallet
              </Button>
            </div>

            <DialogFooter className="-mx-6 -mb-6 flex-row items-center justify-between px-6 py-3.5 text-xs text-muted-foreground sm:justify-between">
              <span>Supports Leather &amp; Xverse</span>
              <span>Takes ~2 minutes</span>
            </DialogFooter>
          </>
        ) : null}

        {view.step === "install" ? (
          <>
            <DialogHeader className="gap-2 pr-6">
              <button
                type="button"
                onClick={openIntro}
                className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <IconArrowLeft size={14} aria-hidden />
                Back
              </button>
              <DialogTitle className="headline text-2xl/tight">
                Set up a wallet in 2 minutes
              </DialogTitle>
              <DialogDescription className="text-pretty">
                Install one of these free Stacks wallets, create an account,
                then come back here to sign in.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-2.5">
              {WALLET_OPTIONS.map((wallet) => (
                <a
                  key={wallet.id}
                  href={wallet.href}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    posthog.capture("wallet_install_link_click", {
                      wallet: wallet.id,
                    });
                  }}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border p-3.5 transition-colors hover:bg-muted/60"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden
                      className={
                        wallet.isRecommended
                          ? "flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-semibold text-primary-foreground"
                          : "flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-xs font-semibold text-foreground"
                      }
                    >
                      {wallet.monogram}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">
                          {wallet.name}
                        </span>
                        {wallet.isRecommended ? (
                          <Badge variant="secondary">Recommended</Badge>
                        ) : null}
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {wallet.description}
                      </p>
                    </div>
                  </div>
                  <IconExternalLink
                    size={15}
                    className="shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                </a>
              ))}
            </div>

            <div className="rounded-lg border border-border bg-muted/50 p-3 text-xs/relaxed text-muted-foreground">
              <strong className="font-medium text-foreground">
                Quick tip:
              </strong>{" "}
              Your wallet will show a 12- or 24-word recovery phrase during
              setup. Save it offline, as Sigle cannot recover your account if
              you lose it.
            </div>

            <DialogFooter className="-mx-6 -mb-6 flex-col gap-2.5 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-xs text-muted-foreground">
                Just installed it? Refresh to connect.
              </span>
              <Button
                size="sm"
                className="shrink-0"
                onClick={handleRefreshAndConnect}
              >
                <IconRefresh size={14} aria-hidden />
                Refresh &amp; connect
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {view.step === "signing" ? (
          <>
            <DialogHeader className="gap-2 pr-6">
              <DialogTitle className="headline text-2xl/tight">
                Approve sign-in in your wallet
              </DialogTitle>
              <DialogDescription className="text-pretty">
                Check your wallet extension for a signature request to confirm
                you own this address.
              </DialogDescription>
            </DialogHeader>

            <ol className="space-y-3">
              <li className="flex items-center gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-foreground">
                  <IconCheck size={14} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    Wallet connected
                  </p>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {formatReadableAddress(view.address)}
                  </p>
                </div>
              </li>
              <li className="flex items-center gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-accent">
                  <Spinner className="size-3.5" />
                </span>
                <div>
                  <p className="font-medium text-foreground">
                    Sign message to verify ownership
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Waiting for your approval in the wallet popup…
                  </p>
                </div>
              </li>
            </ol>

            <div className="rounded-lg border border-border bg-muted/50 p-3 text-xs/relaxed text-muted-foreground">
              <strong className="font-medium text-foreground">
                Safe &amp; free:
              </strong>{" "}
              This only signs a plain text message (&ldquo;Sign in to
              Sigle.&rdquo;). It cannot spend funds or trigger a blockchain
              transaction.
            </div>

            <DialogFooter className="-mx-6 -mb-6 px-6 py-3.5 text-xs text-muted-foreground sm:justify-start">
              Don&apos;t see the popup? Check your browser extension icon.
            </DialogFooter>
          </>
        ) : null}

        {view.step === "cancelled" ? (
          <>
            <DialogHeader className="gap-2 pr-6">
              <DialogTitle className="headline text-2xl/tight">
                Signature wasn&apos;t completed
              </DialogTitle>
              <DialogDescription className="text-pretty">
                {view.reason === "error"
                  ? "Something went wrong while verifying your signature. Try signing again or switch wallets."
                  : "Your wallet is connected, but Sigle needs a quick free signature before creating your session."}
              </DialogDescription>
            </DialogHeader>

            <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 p-3.5 text-xs/relaxed text-muted-foreground">
              <IconAlertCircle
                size={16}
                className="mt-0.5 shrink-0 text-accent"
                aria-hidden
              />
              <p>
                Connected as{" "}
                <span className="font-mono text-foreground">
                  {formatReadableAddress(view.address)}
                </span>
                . Signing only verifies ownership and costs nothing.
              </p>
            </div>

            <DialogFooter className="-mx-6 -mb-6 px-6 py-4">
              <Button
                variant="outline"
                onClick={() => {
                  void connectWithWallet();
                }}
              >
                Switch wallet
              </Button>
              <Button
                onClick={() => {
                  posthog.capture("siws_retry_click");
                  void signMessage(view.address);
                }}
              >
                Try signing again
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
