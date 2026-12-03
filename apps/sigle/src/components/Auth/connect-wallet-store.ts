import { create } from "zustand";

export const CONNECT_AFTER_RELOAD_KEY = "sigle:connect-after-reload";

export type ConnectWalletView =
  | { readonly step: "closed" }
  | { readonly step: "intro" }
  | { readonly step: "install" }
  | {
      readonly step: "signing";
      readonly address: string;
      readonly attempt: number;
    }
  | {
      readonly step: "cancelled";
      readonly address: string;
      readonly reason: "rejected" | "error";
    };

interface ConnectWalletStore {
  nextAttempt: number;
  view: ConnectWalletView;
  openIntro: () => void;
  openInstall: () => void;
  openSigning: (address: string) => number;
  isSigningAttempt: (attempt: number) => boolean;
  completeSigning: (attempt: number) => boolean;
  openCancelled: (
    address: string,
    reason: "rejected" | "error",
    attempt: number,
  ) => void;
  close: () => void;
}

export const useConnectWalletStore = create<ConnectWalletStore>()(
  (set, get) => ({
    nextAttempt: 0,
    view: { step: "closed" },
    openIntro: () => set({ view: { step: "intro" } }),
    openInstall: () => set({ view: { step: "install" } }),
    openSigning: (address) => {
      const attempt = get().nextAttempt + 1;
      set({
        nextAttempt: attempt,
        view: { step: "signing", address, attempt },
      });

      return attempt;
    },
    isSigningAttempt: (attempt) => {
      const { view } = get();

      return view.step === "signing" && view.attempt === attempt;
    },
    completeSigning: (attempt) => {
      if (!get().isSigningAttempt(attempt)) {
        return false;
      }

      set({ view: { step: "closed" } });

      return true;
    },
    openCancelled: (address, reason, attempt) =>
      set((state) => {
        if (state.view.step !== "signing" || state.view.attempt !== attempt) {
          return state;
        }

        return { view: { step: "cancelled", address, reason } };
      }),
    close: () => set({ view: { step: "closed" } }),
  }),
);

interface InjectedStacksProvider {
  readonly request?: () => Promise<void>;
}

declare global {
  interface Window {
    StacksProvider?: InjectedStacksProvider;
    BlockstackProvider?: InjectedStacksProvider;
    LeatherProvider?: InjectedStacksProvider;
    AsignaProvider?: InjectedStacksProvider;
    XverseProviders?: {
      BitcoinProvider?: InjectedStacksProvider;
    };
    FordefiProviders?: {
      UtxoProvider?: InjectedStacksProvider;
    };
  }
}

/**
 * Checks whether any Stacks wallet extension is injected in the browser using
 * the same WBIP-004 registry and default provider globals that
 * `@stacks/connect` inspects.
 */
export const hasInstalledStacksWallet = (): boolean => {
  if (typeof window === "undefined") {
    return false;
  }

  if (
    (Array.isArray(window.wbip_providers) &&
      window.wbip_providers.length > 0) ||
    (Array.isArray(window.webbtc_stx_providers) &&
      window.webbtc_stx_providers.length > 0)
  ) {
    return true;
  }

  return Boolean(
    window.LeatherProvider ||
    window.XverseProviders?.BitcoinProvider ||
    window.AsignaProvider ||
    window.FordefiProviders?.UtxoProvider ||
    window.StacksProvider ||
    window.BlockstackProvider,
  );
};
