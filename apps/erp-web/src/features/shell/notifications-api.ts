// Notifications (06 `notifications(id, title, body, link, read_at, created_at)`), served by
// an in-memory stand-in with the API's behaviour until GET/POST /notifications exist.
// Replace only this file's functions with api-client calls; the hooks stay.
import type { I18nText } from '@nexus/core-metadata';

export interface ShellNotification {
  id: string;
  title: I18nText;
  body: I18nText;
  /** Deep link into the app, or null. */
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function initial(): ShellNotification[] {
  return [
    {
      id: 'n-approval',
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
      id: 'n-overdue',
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
      id: 'n-report',
      title: { en: 'Collection report is ready', bn: 'আদায় রিপোর্ট তৈরি হয়েছে' },
      body: { en: 'November 2026, all projects.', bn: 'নভেম্বর ২০২৬, সব প্রকল্প।' },
      link: '/reports/collections',
      createdAt: minutesAgo(60 * 26),
      readAt: minutesAgo(60 * 20),
    },
  ];
}

let items = initial();
const copy = () => items.map((n) => ({ ...n }));

export const notificationsApi = {
  list: (): Promise<ShellNotification[]> => Promise.resolve(copy()),
  markRead: (ids: readonly string[] | 'all'): Promise<void> => {
    const now = new Date().toISOString();
    items = items.map((n) =>
      !n.readAt && (ids === 'all' || ids.includes(n.id)) ? { ...n, readAt: now } : n,
    );
    return Promise.resolve();
  },
  /** Tests only. */
  reset: () => {
    items = initial();
  },
};
