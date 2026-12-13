import type { paths } from "@sigle/sdk";
import createOpenApiFetchClient from "openapi-fetch";
import createReactQueryClient from "openapi-react-query";
import { env } from "@/env";

// Errors of a connection that never opened, so the API never got the request.
const CONNECT_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * Retries the requests whose connection failed for about 5 seconds. Railway
 * starts the sleeping API on the first private-network connection but refuses
 * that connection, and the API listens about half a second later.
 */
const fetchWakingApi: typeof fetch = async (input, init) => {
  for (let attempt = 1; ; attempt++) {
    try {
      // A request body can be sent once, each attempt sends a copy.
      return await fetch(
        typeof input === "object" && "clone" in input ? input.clone() : input,
        init,
      );
    } catch (error) {
      const cause =
        typeof error === "object" && error && "cause" in error
          ? error.cause
          : undefined;
      const code =
        typeof cause === "object" && cause && "code" in cause
          ? cause.code
          : undefined;

      if (
        attempt === 5 ||
        typeof code !== "string" ||
        !CONNECT_ERROR_CODES.has(code)
      ) {
        throw error;
      }

      await new Promise((resolve) => {
        setTimeout(resolve, attempt * 500);
      });
    }
  }
};

const isServer = typeof window === "undefined";

export const sigleApiFetchClient = createOpenApiFetchClient<paths>({
  // On the server, call the API over Railway's private network when set,
  // where the API doesn't rate limit reads (see `API_INTERNAL_URL`).
  baseUrl:
    (isServer ? env.API_INTERNAL_URL : undefined) ?? env.NEXT_PUBLIC_API_URL,
  credentials: "include",
  // Calls the global `fetch` per request, so the tracing wrapper that
  // src/instrumentation.ts installs after this module loads still applies.
  fetch: isServer ? fetchWakingApi : undefined,
});

export const sigleApiClient = createReactQueryClient(sigleApiFetchClient);
