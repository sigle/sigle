import { renderHook } from "@testing-library/react";
import { toast } from "sonner";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { signOut } from "@/lib/auth-client";
import { useStacksLogin } from "./useStacksLogin";

// The SDK chunk fails to download, as after a deploy replaced it.
vi.mock(import("@stacks/connect"), () => {
  throw new Error("Failed to fetch dynamically imported module");
});

vi.mock(import("@/lib/auth-client"), () => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  authClient: {} as never,
  signOut: vi.fn<() => Promise<never>>(),
}));

vi.mock(import("@/lib/auth-hooks"), () => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  useSession: (() => ({ refetch: vi.fn() })) as never,
}));

vi.mock(import("posthog-js/react"), () => {
  const posthog = { capture: vi.fn(), reset: vi.fn() };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return { usePostHog: (() => posthog) as never };
});

vi.mock(import("sonner"), () => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  toast: { error: vi.fn(), success: vi.fn() } as never,
}));

describe("useStacksLogin when the wallet SDK fails to load", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { reload: vi.fn() });
  });

  afterEach(() => {
    delete window.LeatherProvider;
  });

  it("still signs out of Sigle", async () => {
    const { result } = renderHook(() => useStacksLogin());

    await result.current.logout();

    expect(signOut).toHaveBeenCalledOnce();
    expect(window.location.reload).toHaveBeenCalledOnce();
  });

  it("tells the user signing in failed", async () => {
    window.LeatherProvider = {};
    const { result } = renderHook(() => useStacksLogin());

    await result.current.login();

    expect(toast.error).toHaveBeenCalledOnce();
  });
});
