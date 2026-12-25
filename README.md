# Memora API

The API is a Hono application running on Cloudflare Workers with Better Auth
password authentication backed by the existing D1/Drizzle schema. Owner-only
photo storage and journal-entry APIs are implemented.

## Local development

From this directory:

```bash
npm install
```

The local Wrangler configuration expects the Worker at
`http://localhost:8787` and the UI at `http://localhost:3000`. To use different
local ports, update the local `BETTER_AUTH_URL` and `WEB_ORIGIN` values in
`apps/api/wrangler.jsonc`.

For local authentication:

1. Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars`.
2. Generate a secret locally with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`
   and put it in `BETTER_AUTH_SECRET` in `.dev.vars`. Never commit `.dev.vars`.
3. Apply the existing local migrations with `npm run db:migrate:local`.
4. Provision the one allowed owner in local D1. The password is entered twice
   without terminal echo and is stored only as a Better Auth password hash:

   ```bash
   npm run auth:provision-owner -w @memora/api -- rohanv.rvaidya@gmail.com
   ```

5. Start the API with `npm run dev`. In `memora-ui`, copy `.env.example` to
   `.env.local`, then start the UI with `npm run dev`.

Public sign-up is disabled. The provisioning command is fixed to Wrangler's
local `memora-dev` database and cannot provision staging or production. The
owner email is configured in `apps/api/wrangler.jsonc`; pass that same email
to the provisioning command.

`GET /api/v1/health` and `GET /api/v1/status` remain public diagnostics.
`GET /api/v1/me` requires a valid Better Auth session for the configured owner.
Better Auth endpoints are mounted under `/api/auth`.
`GET /api/v1/journal-entries` lists the owner's saved entries, and
`POST /api/v1/journal-entries` persists an entry with a required `title` and
`body` plus an optional owner-owned `photoId`.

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
- `BETTER_AUTH_SECRET` is not committed. Configure it locally in `.dev.vars`
  and in the provider secret manager for deployed environments.
- The staging and production origins and D1 IDs are still placeholders. Do not
  deploy or apply remote migrations until real resources and origins are chosen.

The development Worker is deployed at
<https://memora-api-dev.rohanv-rvaidya.workers.dev> for health/status testing:

- <https://memora-api-dev.rohanv-rvaidya.workers.dev/api/v1/health>
- <https://memora-api-dev.rohanv-rvaidya.workers.dev/api/v1/status>

These deployed health/status endpoints remain public and return status only.
Do not use the development deployment for sign-in until its secret and allowed
origin are configured. The R2 binding is configured but not used by the API.
Staging and production deploy scripts are provided, but do not run
`npm run deploy:staging` or `npm run deploy:production` until real Cloudflare
resources, origins, and private-access controls are configured. These scripts
deploy a Worker; they do not provision accounts, databases, buckets, domains,
or secrets.

## Deploy from Windows

From PowerShell in this directory, run:

```powershell
.\deploy-api.ps1 -Environment production
```

Use `staging` instead of `production` to select staging. The script runs API
tests, type checks, lint, and a Wrangler dry run for the selected environment.
It checks for D1 and R2 bindings and placeholder values, then requires you to
type `DEPLOY` before deploying. `-Yes` skips only that confirmation prompt.
The script does not apply database migrations or provision Cloudflare
resources.

The current configuration is intentionally not deploy-ready: staging still
has placeholder origins and no R2 binding, while production currently points
at the development D1 database and R2 bucket. The script will stop rather than
deploy with those settings. Configure dedicated environment resources first.

## Postman

Import [`postman/Memora-API.postman_collection.json`](postman/Memora-API.postman_collection.json)
in Postman and run the **Health** and **Status** requests. The collection's
`baseUrl` variable defaults to the deployed development Worker URL above; set
it to `http://localhost:8787` to test the local Worker instead. Both requests
include basic response assertions. The private `/api/v1/me`, journal, and photo
routes require a valid owner session.

See the root [Memora delivery plan](../MEMORA_NEXT_STEPS.md), especially
milestone 1, for the overall hosting decisions and deployment checklist.
