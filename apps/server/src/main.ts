import {
  NodeHttpServer,
  NodeRuntime,
  NodeServices,
} from "@effect/platform-node";
import { Cause, Effect, Exit, Layer, Runtime } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder, HttpApiScalar, OpenApi } from "effect/http-api";
import { createServer } from "node:http";
import { SigleApi } from "@/api";
import { AuthRoutesLayer } from "@/api/groups/auth";
import { AdminHandlersLayer } from "@/api/handlers/admin";
import { DraftsHandlersLayer } from "@/api/handlers/drafts";
import { HealthHandlersLayer } from "@/api/handlers/health";
import { MeHandlersLayer } from "@/api/handlers/me";
import { PostsHandlersLayer } from "@/api/handlers/posts";
import { ProfileHandlersLayer } from "@/api/handlers/profile";
import { UsersHandlersLayer } from "@/api/handlers/users";
import { AdminMiddlewareLayer } from "@/api/middleware/admin";
import { UserAuthMiddlewareLayer } from "@/api/middleware/auth-user";
import { BodyLimitLayer } from "@/api/middleware/body-limit";
import { EtagLayer } from "@/api/middleware/etag";
import { OriginCheckLayer } from "@/api/middleware/origin-check";
import {
  GlobalRateLimitLayer,
  RateLimitMiddlewareLayer,
} from "@/api/middleware/rate-limit";
import { SchemaErrorMiddlewareLayer } from "@/api/middleware/schema-error";
import { AppConfig } from "@/config";
import { Database } from "@/db";
import { JobsLive } from "@/jobs";
import { ArweaveService } from "@/services/arweave";
import { AuthService } from "@/services/auth";
import { BnsService } from "@/services/bns";
import { ImageFetchClient } from "@/services/image-fetch";
import { ImageProcessingService } from "@/services/image-processing";
import { OpenTimestampsService } from "@/services/opentimestamps";
import { PlanService } from "@/services/plan";
import { PostHogService } from "@/services/posthog";
import { RateLimiterLive } from "@/services/rate-limiter";
import { StorageService } from "@/services/storage";
import { TelemetryLayer } from "@/services/telemetry";

export const CoreServicesLayer = Layer.mergeAll(
  TelemetryLayer.pipe(Layer.provideMerge(PostHogService.layer)),
  ArweaveService.layer,
  OpenTimestampsService.layer,
  ImageProcessingService.layer,
  ImageFetchClient.layer,
  StorageService.layer,
  BnsService.layer,
).pipe(Layer.provideMerge(AppConfig.layer), Layer.provide(NodeServices.layer));

export const ApiHandlersLayer = Layer.mergeAll(
  HealthHandlersLayer,
  MeHandlersLayer,
  DraftsHandlersLayer,
  ProfileHandlersLayer,
  UsersHandlersLayer,
  PostsHandlersLayer,
  AdminHandlersLayer,
);

export const ApiMiddlewareLayer = Layer.mergeAll(
  RateLimitMiddlewareLayer,
  UserAuthMiddlewareLayer,
  AdminMiddlewareLayer,
  SchemaErrorMiddlewareLayer,
);

export const AuthLayer = Layer.mergeAll(AuthService.layer, PlanService.layer);

export const CorsLayer = Layer.unwrap(
  Effect.map(AppConfig, (config) =>
    HttpRouter.cors({
      allowedOrigins: [config.APP_URL],
      credentials: true,
      // Browsers only let cross-origin pages read CORS-safelisted response
      // headers unless they are exposed.
      exposedHeaders: [
        "location",
        "etag",
        "retry-after",
        "x-ratelimit-limit",
        "x-ratelimit-remaining",
        "x-ratelimit-reset",
      ],
    }),
  ),
);

// The served spec lists this deployment's URL as its server. It is only known
// from the config, so it is added here rather than on `SigleApi`.
const ServedApiLayer = Layer.unwrap(
  Effect.map(AppConfig, (config) => {
    const api = SigleApi.annotate(OpenApi.Servers, [
      {
        url: config.API_URL,
        description:
          config.STACKS_ENV === "mainnet" ? "Stacks mainnet" : "Stacks testnet",
      },
    ]);

    return Layer.mergeAll(
      HttpApiBuilder.layer(api, { openapiPath: "/_openapi.json" }),
      // The page loads Scalar from jsDelivr, pinned to the version that
      // Effect inlines, instead of inlining its 5 MB bundle in every response.
      HttpApiScalar.layerCdn(api, {
        path: "/_scalar",
        version: "1.81.0",
        scalar: {
          favicon: new URL("/favicon.ico", config.APP_URL).toString(),
          defaultOpenAllTags: true,
          authentication: { preferredSecurityScheme: "sessionCookie" },
          agent: { disabled: true },
        },
      }),
    );
  }),
);

export const ApiRoutesLayer = Layer.mergeAll(
  ServedApiLayer,
  AuthRoutesLayer,
  // Registered in this order, so CORS wraps the global limit, whose 429s
  // then carry the CORS headers the app needs to read them, and the limit
  // wraps the Origin check, so rejected writes still count against it.
  OriginCheckLayer.pipe(
    Layer.provideMerge(GlobalRateLimitLayer),
    Layer.provideMerge(CorsLayer),
  ),
  EtagLayer,
  BodyLimitLayer,
).pipe(Layer.provide(ApiHandlersLayer), Layer.provide(ApiMiddlewareLayer));

export const HttpServerLayer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* AppConfig;

    // No log line per request: it cost about 40% of the CPU of a `/health`
    // request and 10% of a post list, and Railway's edge already logs every
    // request. Failed requests are still reported to PostHog error tracking.
    return HttpRouter.serve(ApiRoutesLayer, { disableLogger: true }).pipe(
      Layer.provide(NodeHttpServer.layer(createServer, { port: config.PORT })),
    );
  }),
);

export const MainLayer = HttpServerLayer.pipe(
  Layer.provide(JobsLive),
  Layer.provide(AuthLayer),
  Layer.provide(RateLimiterLive),
  Layer.provide(Database.layer),
);

export const startupProgram = Effect.gen(function* () {
  const config = yield* AppConfig;
  yield* Effect.logInfo("Sigle server initialized", {
    stacksEnv: config.STACKS_ENV,
    port: config.PORT,
  });
});

/**
 * A stop signal (SIGTERM, SIGINT) ends the server with code 0 rather than
 * Effect's 130: Litestream, which runs the server in production (`start.sh`),
 * only syncs the last database changes after a server it stopped exits
 * cleanly. Railway sends SIGTERM on every deploy and before sleeping.
 */
const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
    onExit(0);
  } else {
    Runtime.defaultTeardown(exit, onExit);
  }
};

if (import.meta.main) {
  startupProgram.pipe(
    Effect.andThen(Layer.launch(MainLayer)),
    Effect.provide(CoreServicesLayer),
    NodeRuntime.runMain({ teardown }),
  );
}
