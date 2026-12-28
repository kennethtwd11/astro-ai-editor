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
      error: error instanceof Error ? error.message : 'Unknown error'
    });
    throw error;
  }
});
