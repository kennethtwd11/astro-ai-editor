import type { APIRoute } from 'astro';
import db from '../../lib/server/db';
import { logger } from '../../lib/server/logger';

// GitHub Pages gets a static preview file. Node hosting gets a live DB check.
export const prerender = process.env.GITHUB_PAGES === 'true';

export const GET: APIRoute = ({ locals }) => {
  try {
    db.prepare('SELECT 1').get();
    return Response.json(
      { ok: true, service: 'astro-ai-editor', status: 'running', checks: { database: 'ok' } },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    logger.error('health.database_check_failed', {
      requestId: locals.requestId,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json(
      { ok: false, service: 'astro-ai-editor', status: 'degraded', checks: { database: 'failed' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
};
