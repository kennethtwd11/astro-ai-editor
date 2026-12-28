import type { APIRoute } from 'astro';

// Export as a static JSON file for the GitHub Pages preview.
// The production Node deployment can still serve this endpoint.
export const prerender = true;

export const GET: APIRoute = () => {
  return new Response(
    JSON.stringify({
      ok: true,
      service: 'astro-ai-editor',
      status: 'running'
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    }
  );
};
