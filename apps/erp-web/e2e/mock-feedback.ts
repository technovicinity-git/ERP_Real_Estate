// Mock of in-app feedback (P9-13): POST /feedback, GET /admin/feedback and the screenshot. Same
// checks as erp-api's FeedbackService (apps/erp-api/test/api/feedback.test.ts covers the server).
import type { FeedbackItem, SendFeedbackRequest } from '@nexus/contracts';
import type { Route } from '@playwright/test';

/** A 1×1 PNG. */
export const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export class MockFeedback {
  items: FeedbackItem[] = [];
  readonly sent: SendFeedbackRequest[] = [];
  private n = 0;

  claims(path: string) {
    return path === '/feedback' || path.startsWith('/admin/feedback');
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    if (method === 'POST' && path === '/feedback') {
      const b = body as SendFeedbackRequest;
      if (b.message.trim().length < 3)
        return this.json(route, 400, {
          error: { code: 'VALIDATION_FAILED', message: 'Too short', requestId: 'req_e2e' },
        });
      this.sent.push(b);
      this.n += 1;
      const item: FeedbackItem = {
        id: `00000000-0000-4000-8000-${String(this.n).padStart(12, '0')}`,
        kind: b.kind,
        message: b.message.trim(),
        page: b.page,
        runtimeVersion: '1.0.0',
        hasScreenshot: !!b.screenshot,
        user: { id: null, name: 'Rahim Uddin' },
        createdAt: '2026-12-14T04:00:00.000Z',
        status: 'pending',
        sentAt: null,
      };
      this.items.unshift(item);
      return this.json(route, 201, { item });
    }
    if (method === 'GET' && path === '/admin/feedback') {
      const page = Number(query.get('page') ?? 1);
      const size = Number(query.get('pageSize') ?? 25);
      return this.json(route, 200, {
        items: this.items.slice((page - 1) * size, page * size),
        meta: { page, pageSize: size, total: this.items.length },
      });
    }
    if (method === 'GET' && /^\/admin\/feedback\/[^/]+\/screenshot$/.test(path))
      return route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX });
    return this.json(route, 404, {
      error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'req_e2e' },
    });
  }
}
