# Deployment

The website and the API are hosted on [Railway](https://railway.com/), in the `sigle-v2` project. It has two environments, which run the same services:

| Service        | App                 | `mainnet` domain        | `testnet` domain         |
| -------------- | ------------------- | ----------------------- | ------------------------ |
| `web`          | `apps/sigle`        | `www.sigle.io`          | `testnet.sigle.io`       |
| `server`       | `apps/server`       | `api.sigle.io`          | `testnet-api.sigle.io`   |
| `files`        | `apps/files`        | `files.sigle.io`        | `testnet-files.sigle.io` |
| `docs`         | `apps/docs`         | `docs.sigle.io`         | Railway domain           |
| `json-schemas` | `apps/json-schemas` | `json-schemas.sigle.io` | Railway domain           |

Both environments deploy the same commits of `main`. The documentation and the metadata JSON Schemas are static Railway Websites, see [Documentation website](#documentation-website) and [JSON Schemas](#json-schemas). They run in both environments, but only mainnet's have custom domains; testnet's keep their Railway-generated domains.

The `mainnet` environment is configured here but not created yet. Before its first `railway config apply`:

- Create the `mainnet` environment in the `sigle-v2` project, and add `www.sigle.io`, `api.sigle.io` and `files.sigle.io` to its services in the Railway dashboard.
- Move `docs.sigle.io` and `json-schemas.sigle.io` from the testnet `docs` and `json-schemas` services to the mainnet ones, in the dashboard: remove each from testnet, then add it on mainnet. The configuration never removes a custom domain, so applying it to testnet leaves them in place. Each site is down from the removal until the mainnet one serves it.
- Set Settings > Website type to "Static site" on the mainnet `docs` and `json-schemas` services, as on testnet.
- Copy the mainnet secrets to the new services with `scripts/sync-railway-env.sh mainnet`.

## Deploys

Railway deploys a service on every push to `main` that changes one of its watched paths, once the GitHub checks of the commit pass. `web`, `server` and `files` are built from their `Dockerfile`.

`server` has a volume, so Railway stops the running deployment before starting the new one: the API is down for a few seconds on each deploy, and the service runs a single replica.

## Database and backups

`server` stores its data in a SQLite database on its `server-volume` volume, at `/data/sigle.db`. [Litestream](https://litestream.io) runs beside the server (`apps/server/start.sh`) and ships the database to its own R2 bucket: changes every minute, a full snapshot every day, and the last changes when the server stops (on a deploy or when it sleeps). Snapshots are kept 30 days. Losing the volume loses about the last minute of writes. Litestream logs each failed upload as an error.

Backups are off while `LITESTREAM_BUCKET` is unset. The backup token (`LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY`) is an R2 API token with **Object Read & Write** on that bucket only.

When the volume has no database, such as a new or wiped volume, `start.sh` restores the latest backup before starting the server. To roll back to the latest backup, wipe `server-volume` from its settings in the Railway dashboard; Railway redeploys the service, which restores it.

To read the database at an earlier point, restore a copy with the backup credentials, for example on your machine with the `LITESTREAM_*` variables set:

```sh
litestream restore -config apps/server/litestream.yml -timestamp 2026-11-02T10:00:00Z -o sigle.db "$DATABASE_PATH"
```

Set `DATABASE_PATH` to any path, it only picks the database entry in the config. Restore points begin at the oldest daily snapshot still kept.

`server` sleeps after 5 to 10 minutes without outbound traffic. Its background jobs (publishing, OpenTimestamps upgrades, thumbhashes, retries) and periodic reconciliations wait until the next request wakes it.

## Uploaded images

The server stores uploaded images in the `uploads` Railway bucket, which is private. The `files` service (`apps/files`, in Rust) serves them, and Railway's edge caches them: each image key contains a hash of its content, so a file never changes.

## Railway configuration

The services, their build and deploy settings, domains and variables are defined in [`.railway/railway.ts`](../.railway/railway.ts) ([Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code)). Change the file instead of the Railway dashboard, then sync it:

```sh
railway config plan   # preview the changes
railway config apply  # apply them
```

These commands need Railway CLI 5.42.1 or newer: since `railway` 3.21.0 (the root `package.json`), the IaC engine ships in the CLI, and older CLIs stop with an upgrade error.

Railway does not read this file when deploying, so merging a change does nothing until it is applied, to each environment. The file sets the domains of each environment and refuses any other environment; select one with `railway environment <name>` before planning. A new custom domain must first be added to its service in the Railway dashboard, since the configuration cannot register one.

## Environment variables

- **Non-secret values** are committed in each app's `.env.mainnet` and `.env.testnet`. The website builds it into the image; the server loads it on startup, and variables set on Railway take precedence. The website's Docker build uses the `.env.<environment>` file named by Railway's `RAILWAY_ENVIRONMENT_NAME`, and fails if it doesn't exist.
- **Secrets** are stored in 1Password Environments and copied to Railway with [`scripts/sync-railway-env.sh`](../scripts/sync-railway-env.sh), which redeploys the service:

  ```sh
  scripts/sync-railway-env.sh testnet
  ```

  `.railway/railway.ts` owns every variable of the services it declares, so a new secret must also be listed there with `preserve()`, or the next apply deletes it.

- **References** to other services are set in `.railway/railway.ts`.

## Private network

The website's server-side calls to the API (page renders, the RSS feed, Open Graph images) go to `API_INTERNAL_URL`, the server on Railway's private network, instead of the public `NEXT_PUBLIC_API_URL`. The browser keeps calling the public URL.

The API rate limits clients by IP, but these calls come from the website for every visitor at once, so the API doesn't rate limit GET requests addressed to its private domain (`RAILWAY_PRIVATE_DOMAIN`, set by Railway). Railway's edge answers requests for a `*.railway.internal` host itself, so only the project's services can send one. Other methods stay limited, whoever calls them. Page floods are not limited by the API this way; limit them in front of the website instead.

## Tracing

`web` and `server` send their traces to Railway, where they appear on the project's **Traces** page next to the spans of Railway's edge. One trace follows a request from the edge through the website, into the API calls it makes, and down to the server's SQL queries.

- Tracing is switched on per service with `tracing` in [`.railway/railway.ts`](../.railway/railway.ts). On the next deploy Railway adds the `OTEL_*` variables the apps export with.
- The server exports its Effect spans with Effect's OTLP exporter (`apps/server/src/services/telemetry.ts`). It also needs `OTEL_TRACES_EXPORTER=otlp`, which Railway doesn't set, so it is set in `.railway/railway.ts`.
- The website exports Next.js spans with `@vercel/otel` (`apps/sigle/src/instrumentation.ts`), and sends the trace context to the API on server-side `fetch` calls.
- Without the `OTEL_*` variables, such as in local development, neither app exports anything.
- Errors are reported to PostHog error tracking, separately from the traces.

## Source maps

The `web` build uploads its source maps to PostHog error tracking, so the stack traces of website errors show the original code, then deletes them so they are never served. `withPostHogConfig` in `apps/sigle/next.config.ts` does this when both variables are set:

- `POSTHOG_PERSONAL_API_KEY`, a secret: a PostHog personal API key with write access to error tracking. Railway passes it to the Docker build as a build argument.
- `POSTHOG_PROJECT_ID`, in `apps/sigle/.env.testnet`.

Without them, such as in local and CI builds, nothing is uploaded. A failed upload doesn't fail the deploy: the build logs the error, deletes the source maps, and the release's stack traces stay minified.

## Documentation website

`apps/docs` is a static Astro site, served by the `docs` service as a static Railway Website, like the [JSON Schemas](#json-schemas).

The root `Staticfile` makes unknown pages return 404 instead of the home page.

## JSON Schemas

The `$schema` of signed metadata, such as `https://json-schemas.sigle.io/posts/1.0.0.json`, is the URL of its JSON Schema. The `json-schemas` service serves the schemas the SDK generates (`packages/sdk/jsonschemas`) as a static Railway Website. Signed metadata keeps its schema URL forever, so a published schema file must never be removed or renamed.

Railway IaC can't declare a Website yet, so the service's **Website type** is set to **Static site** in the dashboard.
