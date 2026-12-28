import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

const isGitHubPages = process.env.GITHUB_PAGES === 'true';
const publicUrl = process.env.APP_URL ? new URL(process.env.APP_URL) : null;
const allowedDomain = publicUrl ? {
  hostname: publicUrl.hostname,
  protocol: publicUrl.protocol.slice(0, -1),
  ...(publicUrl.port ? { port: publicUrl.port } : {})
} : null;

export default defineConfig({
  site: isGitHubPages ? 'https://kennethtwd11.github.io' : undefined,
  base: isGitHubPages ? '/astro-ai-editor/' : '/',
  output: isGitHubPages ? 'static' : 'server',
  security: {
    // Trust forwarded host/IP headers only for the configured public portal host.
    allowedDomains: !isGitHubPages && allowedDomain ? [allowedDomain] : []
  },
  ...(isGitHubPages ? {} : {
    adapter: node({
      mode: 'standalone',
      bodySizeLimit: 1_048_576
    })
  })
});
