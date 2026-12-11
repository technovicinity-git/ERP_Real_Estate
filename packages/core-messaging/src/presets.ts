// Ready-made provider settings (P1-10). A preset only fills the form — every field stays editable.
// SMS presets follow each gateway's public API documentation and are marked "check with your
// provider": they are untested until a client supplies real credentials (decided 2026-12-04).
import type { HttpSmsConfigInput } from './sms-http.js';
import type { SmtpConfigInput } from './smtp.js';

export interface EmailPreset {
  key: string;
  label: string;
  channel: 'email';
  kind: 'smtp';
  config: Partial<SmtpConfigInput>;
  /** Short help shown under the preset (English; the screen translates generic hints). */
  hint: string;
  docsUrl: string | null;
}

export interface SmsPreset {
  key: string;
  label: string;
  channel: 'sms';
  kind: 'http';
  config: HttpSmsConfigInput;
  hint: string;
  docsUrl: string | null;
  /** Built from public docs; confirm the details with the provider. */
  verify: boolean;
}

export type ProviderPreset = EmailPreset | SmsPreset;

const smtp = (
  key: string,
  label: string,
  config: Partial<SmtpConfigInput>,
  hint: string,
  docsUrl: string | null = null,
): EmailPreset => ({ key, label, channel: 'email', kind: 'smtp', config, hint, docsUrl });

export const EMAIL_PRESETS: readonly EmailPreset[] = [
  smtp(
    'gmail',
    'Gmail / Google Workspace',
    { host: 'smtp.gmail.com', port: 587, security: 'starttls' },
    'Use an app password (Google account → Security → App passwords).',
    'https://support.google.com/a/answer/176600',
  ),
  smtp(
    'microsoft365',
    'Microsoft 365 / Outlook',
    { host: 'smtp.office365.com', port: 587, security: 'starttls' },
    'SMTP AUTH must be enabled for the mailbox.',
    'https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission',
  ),
  smtp(
    'zoho',
    'Zoho Mail',
    { host: 'smtp.zoho.com', port: 465, security: 'tls' },
    'Use smtp.zoho.in / smtp.zoho.eu if your account is in that region.',
    'https://www.zoho.com/mail/help/zoho-smtp.html',
  ),
  smtp(
    'ses',
    'Amazon SES',
    { host: 'email-smtp.ap-south-1.amazonaws.com', port: 587, security: 'starttls' },
    'Change the region in the host; use SES SMTP credentials, not your AWS keys.',
    'https://docs.aws.amazon.com/ses/latest/dg/smtp-connect.html',
  ),
  smtp(
    'brevo',
    'Brevo (Sendinblue)',
    { host: 'smtp-relay.brevo.com', port: 587, security: 'starttls' },
    'User = your Brevo login; password = an SMTP key.',
    'https://help.brevo.com/hc/en-us/articles/7924908994450',
  ),
  smtp(
    'sendgrid',
    'SendGrid',
    { host: 'smtp.sendgrid.net', port: 587, security: 'starttls', username: 'apikey' },
    'User is the word "apikey"; password = your API key.',
    'https://www.twilio.com/docs/sendgrid/for-developers/sending-email/integrating-with-the-smtp-api',
  ),
  smtp(
    'mailgun',
    'Mailgun',
    { host: 'smtp.mailgun.org', port: 587, security: 'starttls' },
    'Use smtp.eu.mailgun.org for EU domains.',
    'https://documentation.mailgun.com/docs/mailgun/user-manual/sending-messages/send-smtp',
  ),
  smtp(
    'cpanel',
    'cPanel / own mail server',
    { host: 'mail.example.com', port: 465, security: 'tls' },
    'Your hosting’s mail server; the user is the full e-mail address.',
  ),
  smtp('custom', 'Custom SMTP', { port: 587, security: 'starttls' }, 'Any SMTP server or relay.'),
];

const sms = (
  key: string,
  label: string,
  config: HttpSmsConfigInput,
  hint: string,
  docsUrl: string | null,
  verify = true,
): SmsPreset => ({ key, label, channel: 'sms', kind: 'http', config, hint, docsUrl, verify });

const p = (key: string, value: string) => ({ key, value });

export const SMS_PRESETS: readonly SmsPreset[] = [
  sms(
    'ssl_wireless',
    'SSL Wireless (ISMS)',
    {
      method: 'POST',
      url: 'https://smsplus.sslwireless.com/api/v3/send-sms',
      bodyType: 'json',
      body: [
        p('api_token', '{{secret.apiToken}}'),
        p('sid', '{{sender}}'),
        p('msisdn', '{{to}}'),
        p('sms', '{{message}}'),
        p('csms_id', '{{messageId}}'),
      ],
      headers: [p('Accept', 'application/json')],
      secretNames: ['apiToken'],
      phoneFormat: 'intl',
      success: { jsonPath: 'status', jsonEquals: 'SUCCESS' },
      messageIdPath: 'smsinfo[0].reference_id',
    },
    'Sender = your SID; the API token is in the ISMS panel.',
    'https://sslwireless.com',
  ),
  sms(
    'bulksmsbd',
    'BulkSMSBD',
    {
      method: 'GET',
      url: 'https://bulksmsbd.net/api/smsapi',
      query: [
        p('api_key', '{{secret.apiKey}}'),
        p('type', 'text'),
        p('number', '{{to}}'),
        p('senderid', '{{sender}}'),
        p('message', '{{message}}'),
      ],
      secretNames: ['apiKey'],
      phoneFormat: 'intl',
      unicode: { mode: 'auto', params: [p('type', 'unicode')] },
      success: { jsonPath: 'response_code', jsonEquals: '202' },
    },
    'Sender ID must be approved by the provider.',
    'https://bulksmsbd.net',
  ),
  sms(
    'alpha_sms',
    'Alpha SMS (sms.net.bd)',
    {
      method: 'POST',
      url: 'https://api.sms.net.bd/sendsms',
      bodyType: 'form',
      body: [
        p('api_key', '{{secret.apiKey}}'),
        p('msg', '{{message}}'),
        p('to', '{{to}}'),
        p('sender_id', '{{sender}}'),
      ],
      secretNames: ['apiKey'],
      phoneFormat: 'intl',
      success: { jsonPath: 'error', jsonEquals: '0' },
      messageIdPath: 'data.request_id',
    },
    'Leave the sender empty to use the default.',
    'https://sms.net.bd',
  ),
  sms(
    'greenweb',
    'Green Web',
    {
      method: 'POST',
      url: 'https://api.greenweb.com.bd/api.php',
      query: [p('json', '')],
      bodyType: 'form',
      body: [p('token', '{{secret.token}}'), p('to', '{{to}}'), p('message', '{{message}}')],
      secretNames: ['token'],
      phoneFormat: 'local',
      success: { bodyContains: 'SENT' },
    },
    'The token is in the Green Web dashboard.',
    'https://greenweb.com.bd',
  ),
  sms(
    'mimsms',
    'MiM SMS',
    {
      method: 'POST',
      url: 'https://api.mimsms.com/api/SmsSending/SMS',
      bodyType: 'json',
      body: [
        p('UserName', '{{secret.userName}}'),
        p('Apikey', '{{secret.apiKey}}'),
        p('MobileNumber', '{{to}}'),
        p('CampaignId', 'null'),
        p('SenderName', '{{sender}}'),
        p('TransactionType', 'T'),
        p('Message', '{{message}}'),
      ],
      secretNames: ['userName', 'apiKey'],
      phoneFormat: 'intl',
      success: { jsonPath: 'statusCode', jsonEquals: '200' },
      messageIdPath: 'trxnId',
    },
    'Transaction type T = transactional.',
    'https://mimsms.com',
  ),
  sms(
    'twilio',
    'Twilio',
    {
      method: 'POST',
      url: 'https://api.twilio.com/2010-04-01/Accounts/ACXXXXXXXXXXXXXXXX/Messages.json',
      bodyType: 'form',
      body: [p('To', '{{to}}'), p('From', '{{sender}}'), p('Body', '{{message}}')],
      auth: { type: 'basic', username: 'ACXXXXXXXXXXXXXXXX' },
      phoneFormat: 'e164',
      success: { statuses: [201] },
      messageIdPath: 'sid',
    },
    'Put your Account SID in the URL and as the user; password = Auth Token; sender = your Twilio number.',
    'https://www.twilio.com/docs/messaging/api/message-resource',
  ),
  sms(
    'infobip',
    'Infobip',
    {
      method: 'POST',
      url: 'https://xxxxx.api.infobip.com/sms/2/text/advanced',
      bodyType: 'raw',
      rawContentType: 'application/json',
      rawBody:
        '{"messages":[{"destinations":[{"to":"{{to}}"}],"from":"{{sender}}","text":"{{message}}"}]}',
      auth: { type: 'header', name: 'Authorization', prefix: 'App ' },
      phoneFormat: 'intl',
      success: { statuses: [200] },
      messageIdPath: 'messages[0].messageId',
    },
    'Use your personal base URL from the Infobip portal.',
    'https://www.infobip.com/docs/api/channels/sms',
  ),
  sms(
    'custom',
    'Custom HTTP gateway',
    {
      method: 'POST',
      url: 'https://sms.example.com/send',
      bodyType: 'form',
      body: [p('to', '{{to}}'), p('text', '{{message}}')],
    },
    'Any gateway with an HTTP API: set the request, authentication and success rule.',
    null,
    false,
  ),
];

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [...EMAIL_PRESETS, ...SMS_PRESETS];
