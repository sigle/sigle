"use client";

import { usePostHog } from "posthog-js/react";
import { useCallback } from "react";
import { createSiwsMessage } from "sign-in-with-stacks";
import { toast } from "sonner";
import {
  hasInstalledStacksWallet,
  useConnectWalletStore,
} from "@/components/Auth/connect-wallet-store";
import { env } from "@/env";
import { authClient, signOut } from "@/lib/auth-client";
import { useSession } from "@/lib/auth-hooks";
import { stacksNetwork } from "@/lib/stacks";

// The wallet SDK is imported when a user clicks, not with the module: the
// header renders this hook on every page, and importing the SDK costs the
// server ~90 ms and ~27 MB, and the browser its download, for every visitor.
const importStacksConnect = () => import("@stacks/connect");

export const useStacksLogin = () => {
  const posthog = usePostHog();
  const { refetch: refetchSession } = useSession();

  const signMessage = useCallback(
    async (address: string) => {
      const { openSigning, openCancelled, isSigningAttempt, completeSigning } =
        useConnectWalletStore.getState();

      const attempt = openSigning(address);
      // The wallet the user picked in the Stacks Connect selector, such as
      // "LeatherProvider". Stacks Connect stores it once the wallet returns
      // its addresses, which always happens before signing.
      const walletProvider =
        (
          await importStacksConnect().catch(() => undefined)
        )?.getSelectedProviderId() ?? null;
      posthog.capture("user_login_sign_message", {
        wallet_provider: walletProvider,
      });

      let nonce: string | undefined;

      try {
        const nonceData = await authClient.siws.nonce();
        nonce = nonceData.data?.nonce;
      } catch {
        openCancelled(address, "error", attempt);
        toast.error("Failed to login");

        return;
      }

      if (!nonce) {
        openCancelled(address, "error", attempt);
        toast.error("Nonce not found");

        return;
      }

      const message = createSiwsMessage({
        address,
        chainId: stacksNetwork.chainId,
        domain: window.location.host,
        statement: "Sign in to Sigle.",
        nonce,
        uri: window.location.origin,
        version: "1",
      });

      let signature: string;

      try {
        const { request } = await importStacksConnect();
        const response = await request("stx_signMessage", {
          message,
        });

        signature = response.signature;
      } catch {
        posthog.capture("user_login_sign_message_error", {
          wallet_provider: walletProvider,
        });
        openCancelled(address, "rejected", attempt);

        return;
      }

      if (!isSigningAttempt(attempt)) {
        return;
      }

      let userId: string;

      try {
        const signInResult = await authClient.siws.verify({
          message,
          signature,
        });

        if (signInResult.error) {
          posthog.capture("user_login_sign_message_error", {
            wallet_provider: walletProvider,
            code: signInResult.error.code,
            error: signInResult.error.message,
          });
          openCancelled(address, "error", attempt);
          toast.error("Failed to login");

          return;
        }

        userId = signInResult.data.user.id;
      } catch {
        posthog.capture("user_login_sign_message_error", {
          wallet_provider: walletProvider,
        });
        openCancelled(address, "error", attempt);
        toast.error("Failed to login");

        return;
      }

      if (!completeSigning(attempt)) {
        return;
      }

      void refetchSession();
      posthog.capture("user_login_sign_message_success", {
        wallet_provider: walletProvider,
      });
      // Identify before capturing so the event belongs to the user, not to
      // the anonymous visitor. PostHogInit identifies with the same ID.
      posthog.identify(userId);
      posthog.capture("wallet_connected", { wallet_provider: walletProvider });
      toast.success("You are now logged in");
    },
    [posthog, refetchSession],
  );

  const connectWithWallet = useCallback(async () => {
    // Close our dialog before opening Stacks Connect so its wallet selector
    // never collides with our modal backdrop or focus trap.
    useConnectWalletStore.getState().close();
    posthog.capture("user_login_start");

    // A failed download of the SDK, such as after a deploy replaced its
    // chunk, is not the user closing their wallet: tell them.
    const stacksConnect = await importStacksConnect().catch(() => undefined);

    if (!stacksConnect) {
      posthog.capture("user_login_sdk_load_error");
      toast.error("Failed to open your wallet, please try again");

      return;
    }

    try {
      const response = await stacksConnect.connect({
        forceWalletSelect: true,
        // TODO network is not working in xverse, it throws an error
        // see https://github.com/hirosystems/connect/issues/460
        // network: env.NEXT_PUBLIC_STACKS_ENV,
      });

      const stxAddress = response.addresses.find((address) =>
        env.NEXT_PUBLIC_STACKS_ENV === "mainnet"
          ? address.address.startsWith("SP")
          : address.address.startsWith("ST"),
      );

      if (!stxAddress) {
        throw new Error("No STX address found");
      }

      posthog.capture("user_login_wallet_success", {
        stxAddress: stxAddress.address,
        wallet_provider: stacksConnect.getSelectedProviderId(),
      });
      posthog.capture("wallet_modal_open", {
        has_wallet_installed: hasInstalledStacksWallet(),
        view: "signing",
      });
      await signMessage(stxAddress.address);
    } catch {
      posthog.capture("user_login_cancel");
    }
  }, [posthog, signMessage]);

  const login = useCallback(async () => {
    const hasWallet = hasInstalledStacksWallet();

    if (!hasWallet) {
      posthog.capture("wallet_modal_open", {
        has_wallet_installed: false,
        view: "intro",
      });
      useConnectWalletStore.getState().openIntro();

      return;
    }

    await connectWithWallet();
  }, [connectWithWallet, posthog]);

  const logout = useCallback(async () => {
    posthog.capture("user_logout");
    // Forget the user, otherwise the next visitor of this browser is
    // tracked as them.
    posthog.reset();
    // Signing out of Sigle must not depend on the SDK loading: the session is
    // what the user asked to end.
    await importStacksConnect().then(
      ({ disconnect }) => disconnect(),
      () => undefined,
    );
    await signOut();
    // Force reload to clear session
    window.location.reload();
  }, [posthog]);

  return {
    login,
    connectWithWallet,
    signMessage,
    logout,
  };
};
