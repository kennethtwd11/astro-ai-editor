# Astro AI Editor

AI-assisted customer portal for managing Astro website drafts, previews, and approval-based publishing.

## Stack
- Astro + Node.js standalone adapter
- TypeScript
- SQLite (planned for the initial single-customer MVP)
- AI API and email magic-link authentication (planned)

## Development

```bash
npm install
npm run dev
```

Production website source must remain separate from this portal. AI edits should happen in isolated draft workspaces, and publishing must require explicit approval.
