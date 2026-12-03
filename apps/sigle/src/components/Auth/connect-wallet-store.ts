import { create } from "zustand";

export const CONNECT_AFTER_RELOAD_KEY = "sigle:connect-after-reload";

export type ConnectWalletView =
  | { readonly step: "closed" }
  | { readonly step: "intro" }
  | { readonly step: "install" }
  | { readonly step: "signing"; readonly address: string }
  | {
      readonly step: "cancelled";
      readonly address: string;
      readonly reason: "rejected" | "error";
    };

interface ConnectWalletStore {
  view: ConnectWalletView;
  openIntro: () => void;
  openInstall: () => void;
  openSigning: (address: string) => void;
  openCancelled: (address: string, reason: "rejected" | "error") => void;
  close: () => void;
}

export const useConnectWalletStore = create<ConnectWalletStore>()((set) => ({
  view: { step: "closed" },
  openIntro: () => set({ view: { step: "intro" } }),
  openInstall: () => set({ view: { step: "install" } }),
  openSigning: (address) => set({ view: { step: "signing", address } }),
  openCancelled: (address, reason) =>
    set({ view: { step: "cancelled", address, reason } }),
  close: () => set({ view: { step: "closed" } }),
}));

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
