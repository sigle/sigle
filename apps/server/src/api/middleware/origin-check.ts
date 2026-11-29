import { Effect, Layer } from "effect";
import {
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { AppConfig } from "@/config";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Rejects with a 403 every request but GET, HEAD and OPTIONS whose `Origin`
 * is neither the website's nor the API's own (the API reference page calls
 * the API from there).
 *
 * The session cookie is `SameSite=Lax`, so a browser attaches it to requests
 * from any same-site page, and CORS does not stop a write that needs no
 * preflight, such as a POST without `Content-Type`. Requests without `Origin`
 * pass: browsers always send it with a write, and other clients such as the
 * website's server or the SDK carry no ambient cookie.
 */
export const OriginCheckLayer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* AppConfig;

    const allowedOrigins = new Set([
      new URL(config.APP_URL).origin,
      new URL(config.API_URL).origin,
    ]);

    const originCheck = HttpMiddleware.make((app) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const origin = request.headers.origin;

        if (
          origin !== undefined &&
          !SAFE_METHODS.has(request.method) &&
          !allowedOrigins.has(origin)
        ) {
          return HttpServerResponse.jsonUnsafe(
            { message: "Requests from this origin are not allowed." },
            { status: 403 },
          );
        }

        return yield* app;
      }),
    );

    return HttpRouter.middleware(originCheck, { global: true });
  }),
);
