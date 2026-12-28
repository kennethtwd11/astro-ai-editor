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
    const response = await next();
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('X-Frame-Options', 'DENY');
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    response.headers.set(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data: https:"
    );
    if (context.url.pathname.startsWith('/api/') || context.url.pathname.startsWith('/dashboard') || context.url.pathname.startsWith('/admin')) {
      response.headers.set('Cache-Control', 'private, no-store');
    }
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
