import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { useStacksLogin } from "@/hooks/useStacksLogin";
import {
  hasInstalledStacksWallet,
  useConnectWalletStore,
} from "./connect-wallet-store";
import { ConnectWalletDialog } from "./ConnectWalletDialog";

const {
  connect,
  disconnect,
  request,
  siwsNonce,
  siwsVerify,
  refetchSession,
  capture,
  resetPostHog,
  toastSuccess,
  toastError,
} = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  request: vi.fn(),
  siwsNonce: vi.fn(),
  siwsVerify: vi.fn(),
  refetchSession: vi.fn(),
  capture: vi.fn(),
  resetPostHog: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock(import("@stacks/connect"), () => ({
  connect,
  disconnect,
  request,
  getSelectedProviderId: () => "LeatherProvider",
}));

vi.mock(import("@/lib/auth-client"), async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    authClient: {
      ...actual.authClient,
      siws: {
        ...actual.authClient.siws,
        nonce: siwsNonce,
        verify: siwsVerify,
      },
    },
    signOut: vi.fn(),
  };
});

vi.mock(import("@/lib/auth-hooks"), () => ({
  useSession: vi.fn().mockReturnValue({
    refetch: refetchSession,
  }),
}));

vi.mock(import("posthog-js/react"), () => ({
  usePostHog: vi.fn().mockReturnValue({
    capture,
    identify: vi.fn(),
    reset: resetPostHog,
  }),
}));

vi.mock(import("sign-in-with-stacks"), () => ({
  createSiwsMessage: vi.fn().mockReturnValue("Sign in to Sigle."),
}));

vi.mock(import("sonner"), async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    toast: Object.assign(vi.fn(), actual.toast, {
      success: toastSuccess,
      error: toastError,
    }),
  };
});

const TEST_ADDRESS = "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W";

const clearInjectedWallets = () => {
  delete window.wbip_providers;
  delete window.webbtc_stx_providers;
  delete window.StacksProvider;
  delete window.BlockstackProvider;
  delete window.LeatherProvider;
  delete window.XverseProviders;
};

const LoginHarness = () => {
  const { login } = useStacksLogin();

  return (
    <>
      <button type="button" onClick={() => void login()}>
        Connect wallet
      </button>
      <ConnectWalletDialog />
    </>
  );
};

describe("hasInstalledStacksWallet", () => {
  beforeEach(() => {
    clearInjectedWallets();
  });

  afterEach(() => {
    clearInjectedWallets();
  });

  it("returns false when no wallet provider is injected", () => {
    expect(hasInstalledStacksWallet()).toBe(false);
  });

  it("detects WBIP-004 registered wallets", () => {
    window.wbip_providers = [{ id: "LeatherProvider", name: "Leather" }];

    expect(hasInstalledStacksWallet()).toBe(true);
  });

  it("detects default provider globals like Xverse nested paths", () => {
    window.XverseProviders = {
      BitcoinProvider: {},
    };

    expect(hasInstalledStacksWallet()).toBe(true);
  });

  it("detects legacy StacksProvider globals", () => {
    window.StacksProvider = {};

    expect(hasInstalledStacksWallet()).toBe(true);
  });
});

describe("ConnectWalletDialog", () => {
  beforeEach(() => {
    clearInjectedWallets();
    useConnectWalletStore.getState().close();
    vi.clearAllMocks();

    connect.mockResolvedValue({
      addresses: [{ address: TEST_ADDRESS }],
    });
    siwsNonce.mockResolvedValue({ data: { nonce: "test-nonce-123" } });
    request.mockResolvedValue({ signature: "0xsig" });
    siwsVerify.mockResolvedValue({ data: { user: { id: "user-1" } } });
  });

  afterEach(() => {
    cleanup();
    clearInjectedWallets();
    useConnectWalletStore.getState().close();
  });

  it("shows onboarding modal when no wallet is installed and tracks install clicks", async () => {
    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));

    expect(
      screen.getByRole("heading", { name: "Sign in with a Stacks wallet" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Free, no crypto needed")).toBeInTheDocument();
    expect(screen.getByText("You own your identity")).toBeInTheDocument();
    expect(screen.queryByText(/\.btc/i)).not.toBeInTheDocument();
    expect(connect).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledWith("wallet_modal_open", {
      has_wallet_installed: false,
      view: "intro",
    });

    await user.click(
      screen.getByRole("button", { name: "Get a free Stacks wallet" }),
    );

    expect(
      screen.getByRole("heading", { name: "Set up a wallet in 2 minutes" }),
    ).toBeInTheDocument();

    const leatherLink = screen.getByRole("link", { name: /Leather/i });
    expect(leatherLink).toHaveAttribute("href", "https://leather.io/");
    leatherLink.addEventListener("click", (event) => {
      event.preventDefault();
    });
    await user.click(leatherLink);

    expect(capture).toHaveBeenCalledWith("wallet_install_link_click", {
      wallet: "leather",
    });

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(
      screen.getByRole("heading", { name: "Sign in with a Stacks wallet" }),
    ).toBeInTheDocument();
  });

  it("skips intro and goes straight to Stacks Connect when a wallet is installed", async () => {
    window.LeatherProvider = {};

    let resolveSign!: (value: { signature: string }) => void;
    request.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSign = resolve;
        }),
    );

    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));

    expect(connect).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("heading", { name: "Sign in with a Stacks wallet" }),
    ).not.toBeInTheDocument();

    expect(
      await screen.findByRole("heading", {
        name: "Approve sign-in in your wallet",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("ST2PT2...SX0W")).toBeInTheDocument();
    expect(capture).toHaveBeenCalledWith("wallet_modal_open", {
      has_wallet_installed: true,
      view: "signing",
    });

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(1);
    });
    resolveSign({ signature: "0xsig" });

    await waitFor(() => {
      expect(
        screen.queryByRole("heading", {
          name: "Approve sign-in in your wallet",
        }),
      ).not.toBeInTheDocument();
    });
    expect(toastSuccess).toHaveBeenCalledWith("You are now logged in");
    expect(refetchSession).toHaveBeenCalledTimes(1);
  });

  it("offers direct retry when the wallet signature is rejected", async () => {
    window.LeatherProvider = {};
    request.mockRejectedValueOnce(new Error("User rejected"));

    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));

    expect(
      await screen.findByRole("heading", {
        name: "Signature wasn't completed",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("ST2PT2...SX0W")).toBeInTheDocument();

    request.mockResolvedValueOnce({ signature: "0xsig" });
    await user.click(screen.getByRole("button", { name: "Try signing again" }));

    expect(capture).toHaveBeenCalledWith("siws_retry_click");
    // Retry signs directly without re-opening wallet selection.
    expect(connect).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith("You are now logged in");
    });
  });

  it("lets a user with an undetected wallet connect from the intro modal", async () => {
    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));
    await user.click(
      screen.getByRole("button", { name: "I already have a wallet" }),
    );

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith("You are now logged in");
    });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("lets the user switch wallets after a rejected signature", async () => {
    window.LeatherProvider = {};
    request.mockRejectedValueOnce(new Error("User rejected"));

    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));

    expect(
      await screen.findByRole("heading", {
        name: "Signature wasn't completed",
      }),
    ).toBeInTheDocument();

    request.mockResolvedValueOnce({ signature: "0xsig" });
    await user.click(screen.getByRole("button", { name: "Switch wallet" }));

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith("You are now logged in");
    });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("does not reopen cancelled view after the user dismisses the signing dialog", async () => {
    window.LeatherProvider = {};

    let rejectSign!: (reason: Error) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectSign = reject;
        }),
    );

    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));

    expect(
      await screen.findByRole("heading", {
        name: "Approve sign-in in your wallet",
      }),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.queryByRole("heading", {
        name: "Approve sign-in in your wallet",
      }),
    ).not.toBeInTheDocument();

    rejectSign(new Error("User rejected"));

    await waitFor(() => {
      expect(capture).toHaveBeenCalledWith("user_login_sign_message_error", {
        wallet_provider: "LeatherProvider",
      });
    });
    expect(
      screen.queryByRole("heading", { name: "Signature wasn't completed" }),
    ).not.toBeInTheDocument();
  });

  it("does not let a superseded signing attempt overwrite a newer signing attempt", async () => {
    window.LeatherProvider = {};

    let rejectFirstSign!: (reason: Error) => void;
    let resolveSecondSign!: (value: { signature: string }) => void;

    request
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirstSign = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondSign = resolve;
          }),
      );

    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));
    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(1);
    });

    // User closes the dialog and starts a second sign-in attempt for the same address.
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Connect wallet" }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(2);
    });

    // The stale first attempt fails; the active second attempt stays in the signing state.
    rejectFirstSign(new Error("User rejected"));

    await waitFor(() => {
      expect(capture).toHaveBeenCalledWith("user_login_sign_message_error", {
        wallet_provider: "LeatherProvider",
      });
    });
    expect(
      screen.getByRole("heading", { name: "Approve sign-in in your wallet" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Signature wasn't completed" }),
    ).not.toBeInTheDocument();

    resolveSecondSign({ signature: "0xsig" });

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith("You are now logged in");
    });
  });

  it("does not let a superseded signing success close a newer attempt", async () => {
    window.LeatherProvider = {};

    let resolveFirstVerify!: (value: {
      data: { user: { id: string } };
    }) => void;
    let rejectSecondSign!: (reason: Error) => void;

    request
      .mockResolvedValueOnce({ signature: "0xfirst-sig" })
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectSecondSign = reject;
          }),
      );
    siwsVerify.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstVerify = resolve;
        }),
    );

    const user = userEvent.setup();
    render(<LoginHarness />);

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));
    await waitFor(() => {
      expect(siwsVerify).toHaveBeenCalledTimes(1);
    });

    // User closes attempt A while verification is in flight and starts attempt B.
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Connect wallet" }));
    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(2);
    });

    // Attempt A finishes verifying, but must not close B or show success.
    resolveFirstVerify({ data: { user: { id: "user-1" } } });
    await Promise.resolve();

    expect(toastSuccess).not.toHaveBeenCalled();
    expect(refetchSession).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Approve sign-in in your wallet" }),
    ).toBeInTheDocument();

    // When attempt B rejects, its retry view still opens cleanly.
    rejectSecondSign(new Error("User rejected"));
    expect(
      await screen.findByRole("heading", {
        name: "Signature wasn't completed",
      }),
    ).toBeInTheDocument();
  });
});
