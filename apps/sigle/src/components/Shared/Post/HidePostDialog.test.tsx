import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { revalidatePostPages } from "@/lib/revalidate-pages";
import { usePostVisibility } from "./HidePostDialog";

// The API client keeps the `fetch` it finds when its module loads, so the
// stub is in place before the imports run.
const { fetchStub } = vi.hoisted(() => {
  const fetchStub = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchStub);

  return { fetchStub };
});

vi.mock(import("@/lib/revalidate-pages"), () => ({
  revalidatePostPages: vi.fn().mockResolvedValue(undefined),
  revalidateProfilePages: vi.fn(),
}));

const ADDRESS = "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W";

describe(usePostVisibility, () => {
  it("expires the author's profile when the account loads after the change", async () => {
    const { promise: me, resolve: loadMe } = Promise.withResolvers<Response>();
    fetchStub.mockImplementation(async (input) => {
      const { url } = new Request(input);

      return url.endsWith("/api/me")
        ? me
        : Response.json({ postId: "p1", hidden: true });
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result } = renderHook(() => usePostVisibility(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    const saved = result.current.setHidden("p1", true);
    loadMe(Response.json({ id: "u1", address: ADDRESS, plan: "free" }));

    expect(await saved).toBe(true);
    await waitFor(() => {
      expect(revalidatePostPages).toHaveBeenCalledWith("p1", ADDRESS);
    });
  });
});
