import { renderHook } from "@testing-library/react";
import { usePostHog } from "posthog-js/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { useStacksLogin } from "./useStacksLogin";

const request = vi.hoisted(() => vi.fn());

vi.mock(import("@stacks/connect"), () => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  request: request as never,
  getSelectedProviderId: () => "LeatherProvider",
}));

vi.mock(import("@/lib/auth-client"), () => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  authClient: {
    siws: {
      nonce: async () => ({ data: { nonce: "abcdef0123456789" } }),
      verify: async () => ({ data: { user: { id: "user-1" } }, error: null }),
    },
  } as never,
  signOut: vi.fn<() => Promise<never>>(),
}));

vi.mock(import("@/lib/auth-hooks"), () => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  useSession: (() => ({ refetch: vi.fn() })) as never,
}));

vi.mock(import("posthog-js/react"), () => {
  const posthog = { capture: vi.fn(), identify: vi.fn(), reset: vi.fn() };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return { usePostHog: (() => posthog) as never };
});

vi.mock(import("sonner"), () => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  toast: { error: vi.fn(), success: vi.fn() } as never,
}));

const ADDRESS = "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM";

describe("useStacksLogin signing the login message", () => {
  it("reports which wallet rejected the signature", async () => {
    request.mockRejectedValueOnce(new Error("User rejected"));
    const posthog = usePostHog();
    const { result } = renderHook(() => useStacksLogin());

    await result.current.signMessage(ADDRESS);

    expect(posthog.capture).toHaveBeenLastCalledWith(
      "user_login_sign_message_error",
      { wallet_provider: "LeatherProvider" },
    );
  });

  it("identifies the user and reports the wallet connection", async () => {
    request.mockResolvedValueOnce({ signature: "0xsignature" });
    const posthog = usePostHog();
    const { result } = renderHook(() => useStacksLogin());

    await result.current.signMessage(ADDRESS);

    expect(posthog.identify).toHaveBeenCalledWith("user-1");
    expect(posthog.capture).toHaveBeenLastCalledWith("wallet_connected", {
      wallet_provider: "LeatherProvider",
    });
    expect(
      vi.mocked(posthog.identify).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(posthog.capture).mock.invocationCallOrder.at(-1)!);
  });
});
