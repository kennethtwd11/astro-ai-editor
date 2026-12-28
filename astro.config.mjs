import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

const isGitHubPages = process.env.GITHUB_PAGES === 'true';

export default defineConfig({
  site: isGitHubPages ? 'https://kennethtwd11.github.io' : undefined,
  base: isGitHubPages ? '/astro-ai-editor/' : '/',
  output: isGitHubPages ? 'static' : 'server',
  ...(isGitHubPages ? {} : {
    adapter: node({
      mode: 'standalone'
    })
  })
});
