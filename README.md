# Astro AI Editor

A separate customer portal for AI-assisted Astro website editing. Customer projects live in isolated draft workspaces and are not connected to live websites.

## Current foundation

- Astro 7.5.3 with the Node.js standalone adapter.
- Node.js 22.23.4 or newer.
- Static GitHub Pages preview build.
- SQLite database with users, roles, settings, settings audit history, one-time login tokens, sessions, IP rate limits, and project metadata.
- Password hashing with Node.js scrypt.
- One-time email sign-in links with explicit confirmation before token consumption.
- IP and per-account sign-in rate limits.
- Configurable session duration, magic-link expiry, project limits, draft retention, AI provider/model, daily AI quota, and application name.
- Administrator dashboard for creating Admin and Client accounts, changing roles, and configuring AI provider defaults.
- AI provider API keys can be stored encrypted at rest in SQLite using a key derived from SESSION_SECRET; the key is never returned to the browser. A hosting-environment AI_API_KEY remains supported as a fallback.
- Configurable AI provider base URL for OpenRouter or an OpenAI-compatible endpoint.
- Server-side GitHub App authentication using short-lived installation tokens, with administrator-only credential setup and repository connection testing.
- Customer dashboard for creating, opening, and archiving isolated Astro starter projects.
- OpenRouter and OpenAI-compatible AI proposal generation, with a configurable model and daily per-customer request limit.
- AI changes are restricted to the homepage Astro file and global CSS. Each change is stored as a proposal and requires customer approval before it is applied to the draft workspace.
- File-path allowlists, workspace containment checks, symlink checks, and atomic replacement for approved draft files.
- Structured JSON logs with request IDs and a live database health endpoint.
- Automated authentication, project-file, and settings tests plus a dependency audit in GitHub Actions.

Existing Astro repository assignment, repository file editing, project uploads, isolated visual preview builds, and publishing to live websites are not implemented yet. The GitHub App connection and repository-list test are now available as the integration foundation. Approved changes can be rolled back while the file still matches the approved proposal. Approved AI changes affect only the isolated draft. Do not connect this portal to a live customer website or enable publishing until sandboxed builds, rollback, and approval-gated publishing are built and tested.

## Local development

Requires Node.js 22.23.4 or later and a working native build environment for better-sqlite3.

~~~bash
cp .env.example .env
npm ci
npm run dev
~~~

## Initial administrator account

Set these values in the private .env file or hosting environment:

- INITIAL_ADMIN_EMAIL
- INITIAL_ADMIN_PASSWORD (minimum 12 characters)

Then run once:

~~~bash
npm run create-admin
~~~

The command creates an administrator account and refuses to overwrite an existing email. Remove the bootstrap variables after account creation. Create Client or Admin accounts later from **Dashboard → System settings → Customer accounts**. Only accounts created by an administrator are allowed to sign in; there is no public self-registration.

## Production environment

Copy .env.example to .env on the Node.js host, or set the same values in the hosting control panel. Never commit the real file.

Required:

- APP_URL: the public HTTPS origin of the portal, for example https://portal.example.com.
- SESSION_SECRET: a random secret of at least 32 characters. It is used to HMAC client IP addresses and derive the encryption key for API credentials stored in the database. Keep it stable and backed up; changing it makes previously stored API credentials unreadable.
- DATABASE_PATH: a persistent SQLite file path.
- DRAFTS_ROOT: a persistent directory for customer project workspaces.
- BACKUP_ROOT: a separate persistent directory for database and draft backups (default: ./storage/backups).
- SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM: SMTP delivery details.

Optional:

- LOG_LEVEL: debug, info, warn, or error.
- AI_API_KEY: optional fallback key for the AI provider. Admins can instead save the key in System settings; stored keys are encrypted using SESSION_SECRET.
- AI_BASE_URL: optional provider API base URL. The provider and base URL can also be configured in System settings.
- GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID, GITHUB_APP_PRIVATE_KEY: optional GitHub App credentials. Alternatively, enter these in Admin Settings, where they are encrypted at rest. The App should have repository metadata read and contents read/write permissions and be installed only on approved repositories.
- INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD: first-run bootstrap only.

Generate a session secret with:

~~~bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
~~~

The application loads .env automatically for dev, start, create-admin, and prune-drafts using Node's --env-file-if-exists option. Hosting-panel environment variables can also be used.

## Production build and start

~~~bash
npm ci
npm run test
npm run check
npm audit
npm run build
npm run backup
npm run start
~~~

The standalone Node server is generated under dist/server/. The included PM2 configuration starts one process on 127.0.0.1:4321:

~~~bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
~~~

Set APP_URL to the final public HTTPS origin before running the production build. Astro uses that hostname to validate forwarded host/IP headers from the trusted reverse proxy.

Configure the hosting reverse proxy (for example, Nginx) to forward HTTPS requests to 127.0.0.1:4321. For a single trusted Nginx proxy, forward the public host and scheme and overwrite the forwarded client address (do not pass through a client-supplied X-Forwarded-For value):

~~~nginx
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-For $remote_addr;
~~~

Keep HTTPS enabled and configure an additional rate limit at the reverse proxy. If Cloudflare sits in front of Nginx, configure Nginx real-IP handling to trust only Cloudflare's published IP ranges before forwarding the client address.

Use a persistent writable volume for both the SQLite database and customer drafts. Back up the database and draft directory together. Do not use an ephemeral deployment filesystem. Keep one PM2 application instance while using the local SQLite database.

## Health and logs

- Live health check: /api/health (returns HTTP 200 when SQLite is reachable, otherwise 503).
- Application logs are structured JSON written to stdout/stderr and include a request ID for troubleshooting.
- Do not expose log files publicly. Never log passwords, magic-link tokens, cookies, authorization headers, or request bodies.

## Draft cleanup

Schedule these commands daily on the Node.js host:

~~~bash
npm run backup
npm run prune-drafts
~~~

The backup command uses SQLite's online backup API and copies the customer draft directory into a timestamped folder under BACKUP_ROOT. Keep backups off the same disk if possible and periodically test restoring them.

The cleanup command archives projects with no recorded activity for the configured retention period and removes their workspace directories. The default is seven days. The editor routes update project activity when an AI proposal is generated or approved; login alone does not extend project lifetime.

## GitHub Pages preview

GitHub Pages is only a static visual preview. It cannot run the Node API routes, SQLite database, authentication, or email delivery. Production must run on the Node.js host.

## Security boundaries

- Never commit SMTP credentials, AI keys, session secrets, or customer passwords.
- Never give an AI model unrestricted shell access.
- Customer workspace paths must be validated and isolated.
- Build customer projects only in a separate sandbox with resource limits and no access to application secrets.
- Publishing must require explicit customer approval.
- Do not connect a live customer website until project import, sandboxed preview, rollback, and approval controls are complete.
