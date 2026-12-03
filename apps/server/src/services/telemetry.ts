import type { Cause } from "effect";
import {
  Config,
  Effect,
  ErrorReporter,
  Layer,
  Logger,
  Match,
  Option,
  References,
  Schema,
  Tracer,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpSerialization, OtlpTracer } from "effect/observability";
import { AppConfig } from "@/config";
import { PostHogService } from "@/services/posthog";

declare global {
  interface BigInt {
    toJSON(): string;
  }
}

// Ensure BigInt values serialize cleanly in JSON responses and logs
BigInt.prototype.toJSON = function toJSON() {
  return this.toString();
};

const IGNORED_HTTP_STATUSES = new Set([401, 404, 422]);

const HttpStatusStruct = Schema.Struct({
  status: Schema.Finite,
});

const decodeHttpStatus = Schema.decodeUnknownOption(HttpStatusStruct);

export interface HttpStatusCandidate {
  readonly status?: number | string | undefined;
  readonly message?: string | undefined;
}

export const isIgnoredHttpStatusError = (
  error: HttpStatusCandidate,
  cause?: Cause.Cause<unknown>,
): boolean => {
  const directStatus = decodeHttpStatus(error);

  if (
    Option.isSome(directStatus) &&
    IGNORED_HTTP_STATUSES.has(directStatus.value.status)
  ) {
    return true;
  }

  if (cause) {
    for (const reason of cause.reasons) {
      const original = Match.value(reason).pipe(
        Match.tag("Fail", (fail) => fail.error),
        Match.tag("Die", (die) => die.defect),
        Match.orElse(() => undefined),
      );

      const reasonStatus = decodeHttpStatus(original);

      if (
        Option.isSome(reasonStatus) &&
        IGNORED_HTTP_STATUSES.has(reasonStatus.value.status)
      ) {
        return true;
      }
    }
  }

  return false;
};

export type ErrorAttributes = ReturnType<typeof ErrorReporter.getAttributes>;

export interface ErrorCaptureTarget {
  readonly captureException: (
    error: Error,
    attributes: ErrorAttributes,
  ) => void;
}

export const makeErrorReporter = (
  target: ErrorCaptureTarget,
): ErrorReporter.ErrorReporter =>
  ErrorReporter.make(({ attributes, cause, error }) => {
    if (isIgnoredHttpStatusError(error, cause)) {
      return;
    }

    target.captureException(error, attributes);
  });

// Reports errors to PostHog error tracking, with their attributes, such as
// the queue and job of a failed job, as properties.
const PostHogErrorReporter = Effect.map(
  Effect.service(PostHogService),
  (posthog) =>
    makeErrorReporter({
      captureException: (error, attributes) =>
        Effect.runSync(posthog.captureException(error, attributes)),
    }),
);

// The first statement keyword wins, so `WITH cte AS (UPDATE ...)` is an
// UPDATE and `SELECT ... FOR UPDATE` a SELECT. The table can be quoted and
// qualified by its schema, as in `"drizzle"."__drizzle_migrations"`.
const SQL_STATEMENTS = [
  ["SELECT", /\bselect\b[\s\S]*?\bfrom\s+(?:"?\w+"?\.)?"?(\w+)/i],
  ["INSERT", /\binsert\s+into\s+(?:"?\w+"?\.)?"?(\w+)/i],
  ["UPDATE", /\bupdate\s+(?:"?\w+"?\.)?"?(\w+)/i],
  ["DELETE", /\bdelete\s+from\s+(?:"?\w+"?\.)?"?(\w+)/i],
] as const;

const SpanNameAttributes = Schema.Struct({
  "http.request.method": Schema.optionalKey(Schema.String),
  "http.route": Schema.optionalKey(Schema.String),
  "db.query.text": Schema.optionalKey(Schema.String),
});

const decodeSpanNameAttributes = Schema.decodeUnknownOption(SpanNameAttributes);

/**
 * The OpenTelemetry name of a span, from attributes only known once it ends:
 * `GET /api/posts/:postId` for a routed request and the query summary, such
 * as `SELECT post`, for an SQL statement. Effect names the first before
 * routing (`GET`) and the second after its database (`railway`).
 */
export const conventionalSpanName = (
  span: Pick<Tracer.Span, "kind" | "attributes">,
): string | undefined => {
  const attributes = decodeSpanNameAttributes(
    Object.fromEntries(span.attributes),
  );

  if (Option.isNone(attributes)) {
    return undefined;
  }

  const {
    "http.request.method": method,
    "http.route": route,
    "db.query.text": query,
  } = attributes.value;

  if (span.kind === "server" && method !== undefined && route !== undefined) {
    return `${method} ${route}`;
  }

  if (span.kind !== "client" || query === undefined) {
    return undefined;
  }

  return SQL_STATEMENTS.flatMap(([statement, pattern]) => {
    const match = pattern.exec(query);

    return match === null
      ? []
      : [{ index: match.index, name: `${statement} ${match[1]}` }];
  }).toSorted((first, second) => first.index - second.index)[0]?.name;
};

// Effect spans have no rename, but the OTLP exporter reads the name when the
// span ends, so it is set just before.
const withConventionalSpanNames = (tracer: Tracer.Tracer): Tracer.Tracer =>
  Tracer.make({
    context: tracer.context,
    span: (options) => {
      const span = tracer.span(options);
      const end = span.end.bind(span);

      // SAFETY: `end` and `name` are plain properties of the OTLP tracer's
      // spans; the interface only marks them readonly for callers.
      const mutableSpan = span as { end: Tracer.Span["end"]; name: string };

      mutableSpan.end = (endTime, exit) => {
        const name = conventionalSpanName(span);

        if (name !== undefined) {
          mutableSpan.name = name;
        }

        end(endTime, exit);
      };

      return span;
    },
  });

/**
 * Whether OpenTelemetry's `traceidratio` sampler keeps a trace at `ratio`. It
 * decides from the trace ID alone, so the website (`@vercel/otel`, with
 * `@opentelemetry/sdk-trace` 2.x) and the API keep the same traces: this is
 * that sampler's computation, which XORs the four 32-bit words of the ID.
 */
export const isTraceIdSampled = (traceId: string, ratio: number): boolean => {
  if (ratio >= 1) {
    return true;
  }

  let accumulation = 0;

  for (let index = 0; index < 32; index += 8) {
    accumulation =
      (accumulation ^ Number.parseInt(traceId.slice(index, index + 8), 16)) >>>
      0;
  }

  return accumulation < Math.floor(Math.max(ratio, 0) * 0xff_ff_ff_ff);
};

// `OTEL_TRACES_SAMPLER=traceidratio` keeps the share `OTEL_TRACES_SAMPLER_ARG`
// of the traces. Railway's edge marks every request it forwards as sampled,
// so a parent-based sampler would keep them all. The first span of the API
// in a trace decides, from the trace ID when the trace comes from elsewhere,
// and Effect makes the spans under an unsampled span unsampled too.
export const withTraceIdRatioSampling = (
  tracer: Tracer.Tracer,
  ratio: number,
): Tracer.Tracer =>
  Tracer.make({
    context: tracer.context,
    span: (options) => {
      const parent = Option.getOrUndefined(options.parent);

      if (!options.sampled || parent?._tag === "Span") {
        return tracer.span(options);
      }

      return tracer.span({
        ...options,
        // A trace that starts here has no ID yet, the span draws it.
        sampled:
          parent === undefined
            ? Math.random() < ratio
            : isTraceIdSampled(parent.traceId, ratio),
      });
    },
  });

// OpenTelemetry ignores an unsupported sampler or an invalid argument, so a
// mistake in these variables keeps every trace instead of stopping the API.
const withSamplingFallback = <A>(config: Config.Config<A>, fallback: A) =>
  config.pipe(
    Config.withDefault(fallback),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning("Invalid trace sampling setting, ignored", error),
        fallback,
      ),
    ),
  );

const TraceSamplingConfig = Effect.all({
  sampler: withSamplingFallback(
    Config.Literals(["always_on", "traceidratio"], "OTEL_TRACES_SAMPLER"),
    "always_on",
  ),
  ratio: withSamplingFallback(Config.Finite("OTEL_TRACES_SAMPLER_ARG"), 1),
});

// Exports spans over OTLP/HTTP when `OTEL_TRACES_EXPORTER=otlp` and an OTLP
// endpoint are set: Railway provides the endpoint, headers and service name
// on traced services. Otherwise it provides no tracer.
const OtlpTracingLayer = Layer.unwrap(
  Effect.gen(function* () {
    const tracer = yield* Effect.service(Tracer.Tracer);

    if (tracer === Tracer.nativeTracer) {
      return Layer.empty;
    }

    const { sampler, ratio } = yield* TraceSamplingConfig;

    return Layer.succeed(
      Tracer.Tracer,
      withConventionalSpanNames(
        sampler === "traceidratio"
          ? withTraceIdRatioSampling(tracer, ratio)
          : tracer,
      ),
    );
  }),
).pipe(
  Layer.provide(OtlpTracer.layerFromConfig()),
  Layer.provide([OtlpSerialization.layerProtobuf, FetchHttpClient.layer]),
);

export const TelemetryLayer: Layer.Layer<
  never,
  never,
  AppConfig | PostHogService
> = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* AppConfig;

    const consoleLogger =
      config.NODE_ENV === "production"
        ? Logger.consoleJson
        : Logger.consolePretty();

    const minLogLevel = config.NODE_ENV === "test" ? "Error" : "Info";

    return Layer.mergeAll(
      Logger.layer([consoleLogger, Logger.tracerLogger]),
      ErrorReporter.layer([PostHogErrorReporter]),
      Layer.succeed(References.MinimumLogLevel, minLogLevel),
      OtlpTracingLayer,
    );
  }),
);
