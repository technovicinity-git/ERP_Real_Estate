// Notifications for unit tests and mocked E2E (P1-10): an in-memory stand-in for
// GET /notifications and POST /notifications/read with the API's behaviour.
import type { MarkReadRequest, NotificationsResponse, NotificationView } from '@nexus/contracts';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function initial(): NotificationView[] {
  return [
    {
      id: '0190f5a2-0000-7000-8000-00000000e001',
      kind: 'core.demo',
      title: { en: 'Booking waiting for your approval', bn: 'একটি বুকিং আপনার অনুমোদনের অপেক্ষায়' },
      body: {
        en: 'BK-2026-0142 · Unit A-5, Lake View Residence · Tk 5,00,000 booking money',
        bn: 'BK-2026-0142 · ইউনিট A-5, লেক ভিউ রেসিডেন্স · ৳ ৫,০০,০০০ বুকিং মানি',
      },
      link: '/real-estate/bookings',
      createdAt: minutesAgo(12),
      readAt: null,
    },
    {
      id: '0190f5a2-0000-7000-8000-00000000e002',
      kind: 'core.demo',
      title: { en: '3 installments are overdue', bn: '৩টি কিস্তি বকেয়া' },
      body: {
        en: 'Customers in Green Valley Tower missed their 1 December installment.',
        bn: 'গ্রিন ভ্যালি টাওয়ারের গ্রাহকরা ১ ডিসেম্বরের কিস্তি দেননি।',
      },
      link: '/real-estate/collections',
      createdAt: minutesAgo(180),
      readAt: null,
    },
    {
      id: '0190f5a2-0000-7000-8000-00000000e003',
      kind: 'core.demo',
      title: { en: 'Collection report is ready', bn: 'আদায় রিপোর্ট তৈরি হয়েছে' },
      body: { en: 'November 2026, all projects.', bn: 'নভেম্বর ২০২৬, সব প্রকল্প।' },
      link: '/reports/collections',
      createdAt: minutesAgo(60 * 26),
      readAt: minutesAgo(60 * 20),
    },
  ];
}

export class FakeNotifications {
  items: NotificationView[] = initial();
  /** Make the next mark-read fail (rollback tests). */
  failMarkRead = false;

  list(): NotificationsResponse {
    return {
      items: this.items.map((n) => ({ ...n })),
      nextCursor: null,
      unread: this.items.filter((n) => !n.readAt).length,
    };
  }

  markRead(body: MarkReadRequest): { unread: number } | null {
    if (this.failMarkRead) return null;
    const now = new Date().toISOString();
    this.items = this.items.map((n) =>
      !n.readAt && ('all' in body || body.ids.includes(n.id)) ? { ...n, readAt: now } : n,
    );
    return { unread: this.items.filter((n) => !n.readAt).length };
  }

  /** Answers a fetch to /notifications…, or null for other paths. */
  async respond(url: string, init?: RequestInit | Request): Promise<Response | null> {
    const path = new URL(url).pathname.replace(/^\/api\/v1/, '');
    if (path === '/notifications') return Response.json(this.list());
    if (path === '/notifications/read') {
      const raw =
        init instanceof Request
          ? await init.text()
          : typeof init?.body === 'string'
            ? init.body
            : '{}';
      const result = this.markRead(JSON.parse(raw) as MarkReadRequest);
      return result
        ? Response.json(result)
        : Response.json(
            { error: { code: 'INTERNAL', message: 'x', requestId: 'req_t' } },
            { status: 500 },
          );
    }
    return null;
  }
}
