# Memora API

The API is a Hono application running on Cloudflare Workers. It is not ready
for private or production use: it currently exposes only health/status routes,
has no authentication, and does not yet have photo or journal APIs.

## Local development

From this directory:

```bash
npm install
npm run dev
```

The local Wrangler configuration expects the Worker at
`http://localhost:8787` and the UI at `http://localhost:3000`. To use different
local ports, update the local `BETTER_AUTH_URL` and `WEB_ORIGIN` values in
`apps/api/wrangler.jsonc`.

Useful checks:

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

`npm run build` runs a Wrangler deployment dry run; it does not deploy. The
current command does not select an environment, so Wrangler warns that several
environments are configured and uses the base `memora-dev` configuration.
Choose an environment explicitly before treating a dry run as validation for
staging or production.

## Cloud configuration status

`apps/api/wrangler.jsonc` currently contains proposed environment names and
placeholder values:

- The staging and production `BETTER_AUTH_URL` and `WEB_ORIGIN` values use
  `.example.invalid`. Replace them only after choosing the real UI/API domains.
- The development D1 database is created and configured. Staging and
  production D1 IDs remain all-zero placeholders; create those resources and
  replace their IDs before using those environments.
- The development R2 bucket `memora-photos-dev` is created and configured as
  the `PHOTOS` binding. Staging and production buckets are not configured.
- The Cloudflare account ID is pinned in Wrangler. Verify it before creating
  or deploying resources for additional environments.
- `workers_dev: true` allows a public `workers.dev` address for deployed
  Workers. Revisit this for production after choosing routes and implementing
  authentication.
- The `PHOTOS` bucket binding is available in the development Worker, but the
  API does not yet read or write photo objects.
- `BETTER_AUTH_SECRET` is not configured and authentication is not implemented.
  Add secrets through Wrangler/provider secret management when a later
  milestone requires them; never commit them.
- Wrangler's configured migrations directory does not exist yet. Do not run
  migration commands until migrations have been created and reviewed.

The development Worker is deployed at
<https://memora-api-dev.rohanv-rvaidya.workers.dev> for health/status testing:

- <https://memora-api-dev.rohanv-rvaidya.workers.dev/api/v1/health>
- <https://memora-api-dev.rohanv-rvaidya.workers.dev/api/v1/status>

These endpoints are public and return status only. The D1 database is empty,
and the R2 binding is configured but not used by the current API. Staging and
production deploy scripts are provided, but do not run
`npm run deploy:staging` or `npm run deploy:production` until real Cloudflare
resources, origins, and private-access controls are configured. These scripts
deploy a Worker; they do not provision accounts, databases, buckets, domains,
or secrets.

## Postman

Import [`postman/Memora-API.postman_collection.json`](postman/Memora-API.postman_collection.json)
in Postman and run the **Health** and **Status** requests. The collection's
`baseUrl` variable defaults to the deployed development Worker URL above; set
it to `http://localhost:8787` to test the local Worker instead. Both requests
include basic response assertions. No authenticated or photo/journal routes
are available yet.

See the root [Memora delivery plan](../MEMORA_NEXT_STEPS.md), especially
milestone 1, for the overall hosting decisions and deployment checklist.
