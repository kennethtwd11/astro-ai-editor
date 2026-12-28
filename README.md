# Astro AI Editor

A separate customer portal for AI-assisted Astro website editing. Customer changes are intended to remain in isolated drafts and must not affect the live website until approval.

## Current foundation

- Astro 5 with Node standalone adapter for production.
- Static GitHub Pages preview build.
- SQLite database for users, one-time login tokens, sessions, and draft metadata.
- Password hashing with Node.js scrypt.
- Email magic-link flow: one-time token, 15-minute expiry, 24-hour session cookie.
- Initial account bootstrap command.
- Seven-day inactive draft cleanup script (keeps archive metadata).

The editor, AI file operations, isolated preview builder, project connection, and approval-gated publishing are not implemented yet. Do not connect this portal to a live customer website until those controls are built and tested.

## Local development

Requires Node.js 22 or later and a working native build environment for `better-sqlite3`.

```bash
npm install
npm run dev
```

## Initial customer account

Set these values in the server environment only (never commit a real `.env` file):

- `INITIAL_ADMIN_EMAIL`
- `INITIAL_ADMIN_PASSWORD` (minimum 12 characters)

Then run once:

```bash
npm run create-admin
```

The command refuses to overwrite an existing account. Remove the bootstrap variables from the environment after account creation.

## Required production environment

Copy `.env.example` to a private `.env` file on the Node.js host and set real values:

- `APP_URL`: public HTTPS origin of the portal.
- `SESSION_SECRET`: generate a long random secret (the current session implementation uses opaque random tokens; keep this secret reserved for upcoming signed preview links).
- `DATABASE_PATH`: persistent SQLite file path.
- `DRAFTS_ROOT`: persistent draft workspace root.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`: SMTP delivery details.

Do not use GitHub Pages as the production host. GitHub Pages is static and cannot run the Node API routes, database, or email delivery.

## Production build and start

```bash
npm install
npm run check
npm run build
npm run start
```

The Node adapter standalone server is generated under `dist/server/`. Keep the process running with your host's process manager (for example, PM2), configure HTTPS at the reverse proxy, and ensure the `storage` directory is writable and backed up. Use a persistent volume; do not place the SQLite database on an ephemeral deployment filesystem.

## Draft cleanup

Schedule this command daily on the Node host:

```bash
npm run prune-drafts
```

It removes workspace directories for drafts with no recorded activity for seven days and marks the database records as archived. The title and dates remain for history. Draft activity must be updated by the future editor routes when a user actually edits, uploads, or chats; login alone must not extend a draft's lifetime.

## GitHub Pages preview

The workflow builds with `GITHUB_PAGES=true`. This is only a visual/static preview. Authentication and API functions are unavailable there. The production Node build uses the server adapter and must be deployed separately.

## Security notes

- Never commit SMTP credentials, AI keys, session secrets, or customer passwords.
- Do not log passwords, magic tokens, cookies, authorization headers, or uploaded content.
- Do not grant an AI model unrestricted shell access.
- Validate every project-relative path and isolate every customer's workspace.
- Publishing must require an explicit customer approval step.
- Add rate limiting at the reverse proxy as well as application-level controls before public production use.
