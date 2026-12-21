import {
  bucket,
  defineRailway,
  github,
  preserve,
  project,
  ref,
  service,
  volume,
} from "railway/iac";

// Every service runs in the region of the server's database volume
const REGION = "europe-west4-drams3a";

// Keeps the spans of 10% of traces, decided from the trace ID by the website
// (src/instrumentation.ts) and Effect's OTLP tracer on the server, which keep
// the same traces. Not parent-based: the edge marks every request it traces as
// sampled, and its own spans are recorded for every request regardless.
const TRACE_SAMPLING_ENV = {
  OTEL_TRACES_SAMPLER: "traceidratio",
  OTEL_TRACES_SAMPLER_ARG: "0.1",
};

// Public domains of each Railway environment. The apps read their URLs from
// the committed `.env.<environment>` files, which must match these. Railway
// configuration cannot register a custom domain: add a new one to its service
// in the dashboard first, or the plan fails.
const DOMAINS = {
  mainnet: {
    web: ["www.sigle.io"],
    server: ["api.sigle.io"],
    files: ["files.sigle.io"],
    docs: ["docs.sigle.io"],
    jsonSchemas: ["json-schemas.sigle.io"],
  },
  testnet: {
    web: ["testnet.sigle.io"],
    server: ["testnet-api.sigle.io"],
    files: ["testnet-files.sigle.io"],
    // The static sites keep their Railway-generated domains on testnet
    docs: [],
    jsonSchemas: [],
  },
};

export default defineRailway((ctx) => {
  // Refuses other environments rather than giving them another one's domains
  const environment = ctx.isEnvironment("mainnet")
    ? "mainnet"
    : ctx.isEnvironment("testnet")
      ? "testnet"
      : undefined;
  if (!environment) {
    throw new Error(
      `No configuration for the Railway environment "${ctx.environmentName ?? ctx.environment}"`,
    );
  }
  const domains = DOMAINS[environment];

  // Both environments deploy every push to main, once the GitHub checks of
  // the commit pass
  const sigle = github("sigle/sigle", { branch: "main", checkSuites: true });

  // The server's SQLite database, mounted at /data (`DATABASE_PATH` in the
  // server Dockerfile). Litestream backs it up to R2. A service with a volume
  // cannot have replicas, and Railway stops the old deployment before
  // starting the new one, so each deploy has a short downtime.
  const serverVolume = volume("server-volume", {
    alerts: { usage: { "100": {}, "80": {}, "95": {} } },
    allowOnlineResize: true,
    region: REGION,
    sizeMB: 5000,
  });

  // Uploaded profile and post images. Buckets are private: the files service
  // serves them publicly. Amsterdam is the bucket region closest to REGION.
  const uploads = bucket("uploads", { region: "ams" });

  const web = service("web", {
    source: sigle,
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "/apps/sigle/Dockerfile",
      watchPatterns: ["/apps/sigle/**", "/packages/sdk/**", "/pnpm-lock.yaml"],
    },
    healthcheck: "/health",
    healthcheckTimeout: 300,
    replicas: { [REGION]: 1 },
    deploy: {
      limitOverride: { containers: { cpu: 1, memoryBytes: 1_000_000_000 } },
      sleepApplication: true,
      restartPolicyMaxRetries: 5,
    },
    domains: domains.web,
    networking: { privateNetworkEndpoint: "sigle-030004d6" },
    // Railway adds the OTEL_* variables on the next deploy, and
    // src/instrumentation.ts exports the app's spans with them.
    tracing: { enabled: true },
    env: {
      ...TRACE_SAMPLING_ENV,
      // Server-side calls to the API go over the private network, where the
      // API doesn't rate limit reads.
      API_INTERNAL_URL:
        "http://${{server.RAILWAY_PRIVATE_DOMAIN}}:${{server.PORT}}",
      // Secret, set from 1Password by scripts/sync-railway-env.sh. Read at
      // build time to upload the source maps to PostHog.
      POSTHOG_PERSONAL_API_KEY: preserve(),
    },
  });

  const server = service("server", {
    source: sigle,
    build: {
      buildEnvironment: "V3",
      builder: "DOCKERFILE",
      dockerfilePath: "/apps/server/Dockerfile",
      watchPatterns: ["/apps/server/**", "/packages/sdk/**", "/pnpm-lock.yaml"],
    },
    // No pre-deploy command: the server applies its migrations on startup.
    // Volumes are not mounted during pre-deploy anyway.
    healthcheck: "/health",
    healthcheckTimeout: 300,
    replicas: { [REGION]: 1 },
    deploy: {
      limitOverride: { containers: { cpu: 1, memoryBytes: 1_000_000_000 } },
      // A cold start takes about 6 seconds (volume, Litestream, then the
      // server), longer than the website's retries wait, so readers got
      // errors. Mainnet stays awake, testnet sleeps to save costs.
      sleepApplication: environment !== "mainnet",
      restartPolicyMaxRetries: 5,
      // Time between SIGTERM and SIGKILL, 0 by default. Litestream uploads
      // the commits of the last minute once the server has exited.
      drainingSeconds: 30,
    },
    domains: domains.server,
    networking: { privateNetworkEndpoint: "sigle" },
    volumeMounts: { "/data": serverVolume },
    // Railway adds the OTEL_* variables on the next deploy. Effect's exporter
    // also needs OTEL_TRACES_EXPORTER, which Railway doesn't set.
    tracing: { enabled: true },
    env: {
      // Railway mounts volumes as root, the image runs as the `server` user
      RAILWAY_RUN_UID: "0",
      // The port Railway assigns by default, set so the website can
      // reference it in API_INTERNAL_URL.
      PORT: "8080",
      OTEL_TRACES_EXPORTER: "otlp",
      ...TRACE_SAMPLING_ENV,
      // Railway's edge sets the client IP in X-Real-IP. Without it, the rate
      // limits would key every public client by the edge's address.
      CLIENT_IP_HEADER: "x-real-ip",
      // Secrets, set from 1Password by scripts/sync-railway-env.sh. A secret
      // added to 1Password must also be listed here or the next apply
      // deletes it.
      // Wallet addresses allowed to use the admin jobs API
      ADMIN_ADDRESSES: preserve(),
      ARWEAVE_PRIVATE_KEY: preserve(),
      AUTH_SECRET: preserve(),
      // Testnet wallets on the Pro plan, ignored on mainnet
      PRO_ADDRESSES: preserve(),
      // Optional, raises the Hiro API rate limits
      HIRO_API_KEY: preserve(),
      // Litestream backups: an R2 bucket of their own, off Railway, with an
      // API token allowed to read and write that bucket only. Backups are off
      // while LITESTREAM_BUCKET is unset, see apps/server/start.sh.
      LITESTREAM_ACCESS_KEY_ID: preserve(),
      LITESTREAM_BUCKET: preserve(),
      LITESTREAM_ENDPOINT: preserve(),
      LITESTREAM_SECRET_ACCESS_KEY: preserve(),
      // Uploaded images go to the uploads bucket. S3_PUBLIC_URL, where they
      // are served, is in apps/server/.env.<environment>.
      S3_ACCESS_KEY_ID: ref(uploads, "ACCESS_KEY_ID"),
      S3_BUCKET: ref(uploads, "BUCKET"),
      S3_ENDPOINT: ref(uploads, "ENDPOINT"),
      S3_SECRET_ACCESS_KEY: ref(uploads, "SECRET_ACCESS_KEY"),
    },
  });

  // Serves the uploads bucket publicly (apps/files). Image keys contain a
  // hash of their content, so the edge caches them for good.
  const files = service("files", {
    source: sigle,
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "/apps/files/Dockerfile",
      watchPatterns: ["/apps/files/**"],
    },
    domains: domains.files,
    healthcheck: "/health",
    replicas: { [REGION]: 1 },
    deploy: {
      // A small Rust proxy that streams each image from the bucket without
      // buffering it, so it needs little memory.
      limitOverride: { containers: { cpu: 1, memoryBytes: 256_000_000 } },
      sleepApplication: true,
      restartPolicyMaxRetries: 5,
    },
    cdn: { enabled: true },
    env: {
      S3_ACCESS_KEY_ID: ref(uploads, "ACCESS_KEY_ID"),
      S3_BUCKET: ref(uploads, "BUCKET"),
      S3_ENDPOINT: ref(uploads, "ENDPOINT"),
      S3_SECRET_ACCESS_KEY: ref(uploads, "SECRET_ACCESS_KEY"),
    },
  });

  // The JSON Schemas of the SDK (packages/sdk/jsonschemas), whose URLs are the
  // `$schema` of signed metadata. A Railway Website: Railway serves `dist`
  // from its CDN with no container. IaC can't declare Websites yet, so the
  // dashboard sets Settings > Website type to "Static site", see
  // docs/deployment.md.
  const jsonSchemas = service("json-schemas", {
    source: sigle,
    domains: domains.jsonSchemas,
    build: {
      builder: "RAILPACK",
      buildCommand:
        "pnpm install --frozen-lockfile && pnpm build --filter=@sigle/json-schemas",
      // Staticfile turns off the index.html fallback of both Websites
      watchPatterns: [
        "/apps/json-schemas/**",
        "/packages/sdk/jsonschemas/**",
        "/Staticfile",
      ],
    },
    cdn: { enabled: true },
    env: {
      // Railpack takes the repository for a Vite site (the root
      // vite.config.ts) and would serve `dist` at the root.
      RAILPACK_SPA_OUTPUT_DIR: "apps/json-schemas/dist",
    },
  });

  // The documentation (apps/docs), a static Astro site served as a Railway
  // Website like json-schemas.
  const docs = service("docs", {
    source: sigle,
    domains: domains.docs,
    build: {
      builder: "RAILPACK",
      buildCommand:
        "pnpm install --frozen-lockfile && pnpm build --filter=@sigle/docs",
      watchPatterns: [
        "/apps/docs/**",
        "/packages/sdk/**",
        "/pnpm-lock.yaml",
        "/Staticfile",
      ],
    },
    cdn: { enabled: true },
    env: {
      RAILPACK_SPA_OUTPUT_DIR: "apps/docs/dist",
    },
  });

  return project("sigle-v2", {
    resources: [web, server, serverVolume, files, jsonSchemas, docs, uploads],
    // This file owns every variable of the services it declares (the
    // default, stated here so it isn't changed by accident): a variable on
    // Railway must be declared or marked `preserve()`, or apply deletes it.
    variables: { managed: true },
  });
});
