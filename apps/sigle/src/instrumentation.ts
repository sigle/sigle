import type { Sampler } from "@opentelemetry/sdk-trace-base";
import type { Instrumentation } from "next";

// Reports errors of server renders, route handlers and server actions to
// PostHog error tracking. There are no Edge routes, so only Node.js reports.
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  const [{ getPostHogServer }, { env }] = await Promise.all([
    import("@/lib/posthog-server"),
    import("@/env"),
  ]);

  getPostHogServer()?.captureException(error, {
    properties: {
      environment: env.NEXT_PUBLIC_STACKS_ENV,
      path: request.path,
      method: request.method,
      routePath: context.routePath,
      routeType: context.routeType,
      routerKind: context.routerKind,
    },
  });
};

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Railway sets the OTLP endpoint, headers and service name on traced
    // services. Without them, nothing registers and no span is recorded.
    if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
      const [{ registerOTel }, { SamplingDecision }, { env }] =
        await Promise.all([
          import("@vercel/otel"),
          import("@opentelemetry/sdk-trace-base"),
          import("@/env"),
        ]);

      // OpenTelemetry's own `traceidratio` sampler keeps other trace IDs than
      // the API's Effect tracer, which keeps a trace when the last 56 bits of
      // its ID reach `(1 - ratio) * 2^56`. This one decides like Effect, so a
      // kept trace has the spans of both.
      const ratio = Number(process.env.OTEL_TRACES_SAMPLER_ARG ?? 1);
      const traceSampler: Sampler = {
        shouldSample: (_context, traceId) => ({
          decision:
            Number(`0x${traceId.slice(-14, -1)}`) >= (1 - ratio) * 2 ** 52
              ? SamplingDecision.RECORD_AND_SAMPLED
              : SamplingDecision.NOT_RECORD,
        }),
        toString: () => `EffectTraceIdRatio{${ratio}}`,
      };

      registerOTel({
        traceSampler:
          process.env.OTEL_TRACES_SAMPLER === "traceidratio"
            ? traceSampler
            : "auto",
        instrumentationConfig: {
          fetch: {
            // Continue the trace into the API: off Vercel, the `traceparent`
            // header is only sent to the URLs listed here.
            propagateContextUrls: [
              env.NEXT_PUBLIC_API_URL,
              ...(env.API_INTERNAL_URL ? [env.API_INTERNAL_URL] : []),
            ],
            // Sending errors to PostHog is not part of the request, but would
            // show up as a span in its trace.
            ignoreUrls: env.NEXT_PUBLIC_POSTHOG_HOST
              ? [new URL(env.NEXT_PUBLIC_POSTHOG_HOST).origin]
              : [],
          },
        },
      });
    }
  }
}
