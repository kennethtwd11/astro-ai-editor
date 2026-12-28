import { randomUUID } from 'node:crypto';
import { defineMiddleware } from 'astro:middleware';
import { logger } from './lib/server/logger';

export const onRequest = defineMiddleware(async (context, next) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  context.locals.requestId = requestId;

  // Log only the pathname and method. Do not log query strings, cookies,
  // authorization headers, form values, or uploaded file contents.
  logger.info('http.request.started', {
    requestId,
    method: context.request.method,
    path: context.url.pathname
  });

  try {
    const originalResponse = await next();
    const headers = new Headers(originalResponse.headers);
    headers.set('X-Request-Id', requestId);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    if (import.meta.env.PROD) {
      headers.set(
        'Content-Security-Policy',
        "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data: https:"
      );
    }
    if (context.url.pathname.startsWith('/api/') || context.url.pathname.startsWith('/dashboard') || context.url.pathname.startsWith('/admin')) {
      headers.set('Cache-Control', 'private, no-store');
    }
    const response = new Response(originalResponse.body, {
      status: originalResponse.status,
      statusText: originalResponse.statusText,
      headers
    });
    logger.info('http.request.completed', {
      requestId,
      method: context.request.method,
      path: context.url.pathname,
      status: response.status,
      durationMs: Date.now() - startedAt
    });
    return response;
  } catch (error) {
    logger.error('http.request.failed', {
      requestId,
      method: context.request.method,
      path: context.url.pathname,
      durationMs: Date.now() - startedAt,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    throw error;
  }
});
