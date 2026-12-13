// Builds the messaging pieces (P1-10) for the server and tests.
import { type AdapterDeps, IntegrationSecretBox } from '@nexus/core-messaging';
import type { CatalogMessageTemplate } from '@nexus/core-metadata';
import type { Database } from '@nexus/db';

import type { MessagingDeps } from '../app.js';
import type { Mailer } from '../mail/mailer.js';
import { NotificationService } from '../notifications/notification-service.js';
import { MailerAdapter } from './mailer-adapter.js';
import { MessagingService } from './messaging-service.js';
import { ProvidersAdmin } from './providers-admin.js';
import { TemplatesAdmin } from './templates-admin.js';

export interface CreateMessagingOptions {
  db: Database;
  templates: readonly CatalogMessageTemplate[];
  /** AUTH_SECRET_KEY; provider secrets are sealed under a key derived from it. */
  secretKey: Buffer;
  /** The server's SMTP (env) for e-mail while the client has no provider; null = none. */
  fallbackMailer: Mailer | null;
  adapters?: AdapterDeps;
  now?: () => Date;
}

export function createMessaging(options: CreateMessagingOptions): MessagingDeps {
  const secrets = new IntegrationSecretBox(options.secretKey);
  const messaging = new MessagingService({
    db: options.db,
    templates: options.templates,
    secrets,
    emailFallback: options.fallbackMailer ? new MailerAdapter(options.fallbackMailer) : null,
    ...(options.adapters ? { adapters: options.adapters } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    messaging,
    providers: new ProvidersAdmin(secrets, messaging),
    templates: new TemplatesAdmin(messaging),
    notifications: new NotificationService(options.db, messaging, options.now),
  };
}
