# Deployment

The website and the API are hosted on [Railway](https://railway.com/), in the `sigle-v2` project. It has two environments, which run the same services:

| Service  | App           | `mainnet` domain | `testnet` domain       |
| -------- | ------------- | ---------------- | ---------------------- |
| `web`    | `apps/sigle`  | `www.sigle.io`   | `testnet.sigle.io`     |
| `server` | `apps/server` | `api.sigle.io`   | `testnet-api.sigle.io` |

Both environments deploy the same commits of `main`. The documentation is a static site on Cloudflare, at `docs.sigle.io`, see [Documentation website](#documentation-website). The metadata JSON Schemas are served the same way at `json-schemas.sigle.io`, see [JSON Schemas](#json-schemas).

The `mainnet` environment is configured here but not created yet. Before its first `railway config apply`:

- Create the `mainnet` environment in the `sigle-v2` project, and add `www.sigle.io` and `api.sigle.io` to its services in the Railway dashboard.
- Move the v1 Gaia API off `api.sigle.io`, and point `LEGACY_GAIA_API_URL` in `apps/sigle/src/app/api/migration/legacy-api.ts` to its new host: the migration route calls it there.
- Serve the mainnet uploads bucket on `files.sigle.io`, the `CDN_URL` in `apps/sigle/.env.mainnet` and `R2_PUBLIC_URL` in `apps/server/.env.mainnet`, and add its name as `R2_BUCKET` in that file. The website only optimizes images from that host.
- Store the mainnet secrets in 1Password Environments, add their IDs to `TARGETS` in `scripts/sync-railway-env.sh`, then copy them to the new services with `scripts/sync-railway-env.sh mainnet`.

## Deploys

Railway deploys a service on every push to `main` that changes one of its watched paths, once the GitHub checks of the commit pass. `web` and `server` are built from their `Dockerfile`.

`server` has a volume, so Railway stops the running deployment before starting the new one: the API is down for a few seconds on each deploy, and the service runs a single replica.

## Database and backups

`server` stores its data in a SQLite database on its `server-volume` volume, at `/data/sigle.db`. [Litestream](https://litestream.io) runs beside the server (`apps/server/start.sh`) and ships the database to its own R2 bucket: changes every minute, a full snapshot every day, and the last changes when the server stops (on a deploy or when it sleeps). Snapshots are kept 30 days. Losing the volume loses about the last minute of writes. Litestream logs each failed upload as an error.

Backups are off while `LITESTREAM_BUCKET` is unset. The backup token (`LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY`) is an R2 API token with **Object Read & Write** on that bucket only.

When the volume has no database, such as a new or wiped volume, `start.sh` restores the latest backup before starting the server. To roll back to the latest backup, wipe `server-volume` from its settings in the Railway dashboard; Railway redeploys the service, which restores it.

To read the database at an earlier point, restore a copy with the backup credentials, for example on your machine with `R2_ENDPOINT` and the `LITESTREAM_*` variables set:

```sh
litestream restore -config apps/server/litestream.yml -timestamp 2026-11-02T10:00:00Z -o sigle.db "$DATABASE_PATH"
```

Set `DATABASE_PATH` to any path, it only picks the database entry in the config. Restore points begin at the oldest daily snapshot still kept.

`server` sleeps after 5 to 10 minutes without outbound traffic. Its background jobs (publishing, OpenTimestamps upgrades, thumbhashes, retries) and periodic reconciliations wait until the next request wakes it.

## Railway configuration

The services, their build and deploy settings, domains and variables are defined in [`.railway/railway.ts`](../.railway/railway.ts) ([Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code)). Change the file instead of the Railway dashboard, then sync it:

```sh
railway config plan   # preview the changes
railway config apply  # apply them
```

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

`apps/docs` is a static Astro site, served by a Cloudflare Worker (`sigle-docs`) as static assets on `docs.sigle.io`. [`apps/docs/wrangler.jsonc`](../apps/docs/wrangler.jsonc) configures the Worker. Workers Builds, Cloudflare's GitHub integration, deploys every push to `main` without waiting for the GitHub checks. Preview builds of other branches are off.

Its build settings live in the Cloudflare dashboard, under the Worker's **Settings** > **Build**:

| Setting           | Value                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------- |
| Root directory    | `apps/docs`                                                                            |
| Build command     | `cd ../.. && pnpm install --frozen-lockfile && pnpm build --filter=@sigle/docs`        |
| Deploy command    | `npx wrangler deploy`                                                                  |
| Build watch paths | `apps/docs/*`, `packages/sdk/*`, `pnpm-lock.yaml`                                      |
| Build variables   | `NODE_VERSION=26`: the build image defaults to Node.js 24, and the repository needs 26 |

pnpm's version comes from `packageManager` in the root `package.json`, and `npx wrangler` runs the version pinned in `apps/docs/package.json`.

Pages are served without a trailing slash (`/developers/api`), the URLs the site links to, and `/developers/api/` redirects there. Astro's `trailingSlash: "never"` makes the sitemap and canonical URLs match.

To check the site as Cloudflare serves it, build it and run it in Wrangler's local runtime:

```sh
pnpm build --filter=@sigle/docs
pnpm --filter=@sigle/docs preview
```

## JSON Schemas

The `$schema` of signed metadata, such as `https://json-schemas.sigle.io/posts/1.0.0.json`, is the URL of its JSON Schema. `apps/json-schemas` serves the schemas the SDK generates (`packages/sdk/jsonschemas`) from a Cloudflare Worker (`sigle-schemas`) as static assets on `json-schemas.sigle.io`, configured by [`apps/json-schemas/wrangler.jsonc`](../apps/json-schemas/wrangler.jsonc). Its build copies them to `dist`, with a `_headers` file that lets browsers fetch them from any origin.

Workers Builds deploys it like the documentation, with these build settings:

| Setting           | Value                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------- |
| Root directory    | `apps/json-schemas`                                                                     |
| Build command     | `cd ../.. && pnpm install --frozen-lockfile && pnpm build --filter=@sigle/json-schemas` |
| Deploy command    | `npx wrangler deploy`                                                                   |
| Build watch paths | `apps/json-schemas/*`, `packages/sdk/jsonschemas/*`                                     |
| Build variables   | `NODE_VERSION=26`                                                                       |

The first deploy creates the `json-schemas.sigle.io` DNS record. Signed metadata keeps its schema URL forever, so a published schema file must never be removed or renamed.

To check the schemas as Cloudflare serves them:

```sh
pnpm build --filter=@sigle/json-schemas
pnpm --filter=@sigle/json-schemas preview
```
