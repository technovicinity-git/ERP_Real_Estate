// P1-10: templates with variables, sealed secrets, phone numbers and SMS sizes, the HTTP SMS
// adapter against a local gateway, every preset, SMTP against a local SMTP server, failover.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import {
  type AddressInfo,
  createServer as createTcpServer,
  type Server as TcpServer,
} from 'node:net';

import { defineModule } from '@nexus/core-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ProviderAdapter } from '../../src/adapter.js';
import { composeMessage, exampleVars, wordingFor } from '../../src/compose.js';
import { formatPhone, normalisePhone, smsSize } from '../../src/phone.js';
import { EMAIL_PRESETS, SMS_PRESETS } from '../../src/presets.js';
import { createAdapter, deliverWithFailover, providerSecretNames } from '../../src/providers.js';
import { IntegrationSecretBox, mergeSecrets } from '../../src/secrets.js';
import {
  buildSmsRequest,
  HttpSmsAdapter,
  type HttpSmsConfigInput,
  HttpSmsConfigSchema,
  jsonAt,
} from '../../src/sms-http.js';
import { SmtpAdapter, SmtpConfigSchema } from '../../src/smtp.js';
import {
  MissingVariableError,
  renderTemplate,
  templateVariables,
  validateTemplate,
} from '../../src/template.js';

const MSG = { channel: 'sms' as const, to: '01712-345678', text: 'Hello', messageId: 'm-1' };

describe('templates with variables', () => {
  it('fills variables and formats money, dates and numbers per language', () => {
    const text = 'Dear {{name}}, Tk {{ amount|money }} on {{day|date}} ({{n|number}})';
    const vars = { name: 'Rahim', amount: '125000.5', day: '2026-12-04', n: 1250000 };
    expect(renderTemplate(text, vars, { locale: 'en' })).toBe(
      'Dear Rahim, Tk ৳1,25,000.50 on 04 Dec 2026 (12,50,000)',
    );
    expect(renderTemplate('{{amount|money}}', vars, { locale: 'bn' })).toBe('৳১,২৫,০০০.৫০');
    // English SMS keeps to the GSM alphabet: Tk instead of ৳.
    expect(renderTemplate('{{amount|money}}', vars, { locale: 'en', channel: 'sms' })).toBe(
      'Tk 1,25,000.50',
    );
  });

  it('escapes values only for HTML', () => {
    const vars = { name: '<b>R&D</b>' };
    expect(renderTemplate('Hi {{name}}', vars, { locale: 'en' })).toBe('Hi <b>R&D</b>');
    expect(renderTemplate('Hi {{name}}', vars, { locale: 'en', html: true })).toBe(
      'Hi &lt;b&gt;R&amp;D&lt;/b&gt;',
    );
  });

  it('refuses to send with a variable missing, naming every one', () => {
    const err = (() => {
      try {
        renderTemplate('{{a}} {{b}} {{a}} {{c}}', { a: 'x', b: '' }, { locale: 'en' });
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(err).toBeInstanceOf(MissingVariableError);
    expect((err as MissingVariableError).variables).toEqual(['b', 'c']);
  });

  it('validates a client wording against the declared variables', () => {
    expect(templateVariables('{{a}} {{b|money}} {{a}}')).toEqual(['a', 'b']);
    expect(validateTemplate('Hi {{name}}, {{amount|money}}', ['name', 'amount'])).toEqual([]);
    expect(validateTemplate('Hi {{nam}} {{amount|euro}} {{ bad name }} {{}}', ['amount'])).toEqual([
      { code: 'unknown_variable', value: 'nam' },
      { code: 'unknown_format', value: 'euro' },
      { code: 'malformed_placeholder', value: '{{ bad name }}' },
      { code: 'malformed_placeholder', value: '{{}}' },
    ]);
    expect(validateTemplate('  ', [])).toEqual([{ code: 'empty' }]);
    expect(validateTemplate('x'.repeat(11), [], { maxLength: 10 })).toEqual([{ code: 'too_long' }]);
  });

  it("composes a module's template, preferring the client's wording", () => {
    const manifest = defineModule({
      key: 'real_estate',
      permissionPrefix: 're',
      label: { en: 'RE', bn: 'RE' },
      messageTemplates: [
        {
          key: 're.collection_receipt',
          label: { en: 'Receipt', bn: 'রসিদ' },
          variables: [
            { name: 'customerName', label: { en: 'Customer', bn: 'গ্রাহক' }, example: 'Rahim' },
            { name: 'amount', label: { en: 'Amount', bn: 'টাকা' }, example: '5000' },
          ],
          defaults: {
            email: {
              en: {
                subject: 'Receipt for {{customerName}}',
                body: 'Dear {{customerName}},\n\nWe received {{amount|money}}.',
              },
              bn: { subject: 'রসিদ', body: 'প্রিয় {{customerName}}, {{amount|money}} পেয়েছি।' },
            },
          },
        },
      ],
    });
    const decl = manifest.messageTemplates[0]!;
    const vars = exampleVars(decl);
    const mail = composeMessage(decl, 'email', 'en', vars);
    expect(mail.subject).toBe('Receipt for Rahim');
    expect(mail.text).toBe('Dear Rahim,\n\nWe received ৳5,000.00.');
    expect(mail.html).toContain('<p style="margin:0 0 12px">Dear Rahim,</p>');
    const own = [
      {
        channel: 'email' as const,
        locale: 'en' as const,
        subject: null,
        body: 'Thanks {{customerName}}',
      },
    ];
    expect(wordingFor(decl, 'email', 'en', own)).toMatchObject({ custom: true });
    expect(composeMessage(decl, 'email', 'en', vars, own)).toMatchObject({
      subject: null,
      text: 'Thanks Rahim',
    });
    expect(wordingFor(decl, 'sms', 'en')).toBeNull();
  });
});

describe('sealed provider secrets', () => {
  const box = new IntegrationSecretBox(Buffer.alloc(32, 9));
  it('round-trips, and a value copied to another provider does not open', () => {
    const sealed = box.seal('t1', 'p1', { password: 's3cret', empty: '' })!;
    expect(sealed).not.toContain('s3cret');
    expect(box.open('t1', 'p1', sealed)).toEqual({ password: 's3cret' });
    expect(() => box.open('t1', 'p2', sealed)).toThrow();
    expect(box.seal('t1', 'p1', {})).toBeNull();
    expect(box.open('t1', 'p1', null)).toEqual({});
  });
  it('write-only updates: a value replaces, null clears, empty or absent keeps', () => {
    expect(mergeSecrets({ a: '1', b: '2', c: '3' }, { a: 'x', b: null, c: '' })).toEqual({
      a: 'x',
      c: '3',
    });
    expect(mergeSecrets({ a: '1' }, undefined)).toEqual({ a: '1' });
  });
});

describe('phone numbers and SMS size', () => {
  it('normalises what people type and prints what the gateway wants', () => {
    for (const input of [
      '01712-345678',
      '+880 1712 345678',
      '8801712345678',
      '00880 1712345678',
      '1712345678',
    ]) {
      expect(normalisePhone(input)).toBe('8801712345678');
    }
    expect(formatPhone('8801712345678', 'e164')).toBe('+8801712345678');
    expect(formatPhone('8801712345678', 'local')).toBe('01712345678');
    expect(formatPhone('447700900123', 'local')).toBe('+447700900123');
    expect(() => normalisePhone('call me')).toThrow();
  });
  it('counts GSM and Unicode parts', () => {
    expect(smsSize('a'.repeat(160))).toEqual({ encoding: 'gsm', characters: 160, parts: 1 });
    expect(smsSize('a'.repeat(161)).parts).toBe(2);
    expect(smsSize('€'.repeat(80))).toMatchObject({ encoding: 'gsm', characters: 160, parts: 1 });
    expect(smsSize('প্রিয় গ্রাহক')).toMatchObject({ encoding: 'unicode', parts: 1 });
    expect(smsSize('ক'.repeat(71)).parts).toBe(2);
  });
});

// ------------------------------------------------------------------ a local SMS gateway

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}
let gateway: Server;
let gatewayUrl: string;
const seen: Seen[] = [];
let answer: { status: number; body: string; delayMs?: number } = {
  status: 200,
  body: '{"ok":true}',
};

beforeAll(async () => {
  gateway = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      setTimeout(() => {
        res.writeHead(answer.status, { 'content-type': 'application/json' });
        res.end(answer.body);
      }, answer.delayMs ?? 0);
    });
  });
  await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
  gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
});
afterAll(() => {
  gateway?.close();
});

const sms = (config: Partial<HttpSmsConfigInput>, secrets: Record<string, string> = {}) =>
  new HttpSmsAdapter({ method: 'POST', url: `${gatewayUrl}/send`, ...config }, secrets);
const last = () => seen.at(-1)!;

describe('HTTP SMS adapter', () => {
  it('GET with query parameters and a query-parameter key', async () => {
    answer = { status: 200, body: '{"response_code":202}' };
    const r = await sms(
      {
        method: 'GET',
        query: [
          { key: 'number', value: '{{to}}' },
          { key: 'message', value: '{{message}}' },
          { key: 'senderid', value: '{{sender}}' },
        ],
        sender: 'NEXUS',
        auth: { type: 'query', name: 'api_key' },
        success: { jsonPath: 'response_code', jsonEquals: '202' },
      },
      { apiKey: 'key-123456' },
    ).send({ ...MSG, text: 'Hi & bye' });
    expect(r).toMatchObject({ ok: true, status: 200 });
    const url = new URL(last().url, gatewayUrl);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      number: '8801712345678',
      message: 'Hi & bye',
      senderid: 'NEXUS',
      api_key: 'key-123456',
    });
    // The provider's answer is kept, with secrets masked.
    answer = { status: 200, body: '{"echo":"key-123456"}' };
    const masked = await sms(
      { method: 'GET', auth: { type: 'query', name: 'k' } },
      { apiKey: 'key-123456' },
    ).send(MSG);
    expect(masked.response).toBe('{"echo":"••••"}');
  });

  it('form and JSON bodies, basic / bearer / header auth, phone formats', async () => {
    answer = { status: 201, body: '{"sid":"SM1"}' };
    let r = await sms(
      {
        bodyType: 'form',
        body: [
          { key: 'To', value: '{{to}}' },
          { key: 'Body', value: '{{message}}' },
        ],
        auth: { type: 'basic', username: 'AC1' },
        phoneFormat: 'e164',
        success: { statuses: [201] },
        messageIdPath: 'sid',
      },
      { password: 'tok' },
    ).send(MSG);
    expect(r).toMatchObject({ ok: true, providerRef: 'SM1' });
    expect(last().headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(last().headers.authorization).toBe(`Basic ${Buffer.from('AC1:tok').toString('base64')}`);
    expect(Object.fromEntries(new URLSearchParams(last().body))).toEqual({
      To: '+8801712345678',
      Body: 'Hello',
    });

    answer = { status: 200, body: '{"status":"SUCCESS","smsinfo":[{"reference_id":"R9"}]}' };
    r = await sms(
      {
        bodyType: 'json',
        body: [
          { key: 'msisdn', value: '{{to}}' },
          { key: 'csms_id', value: '{{messageId}}' },
          { key: 'token', value: '{{secret.apiToken}}' },
        ],
        auth: { type: 'bearer' },
        phoneFormat: 'local',
        secretNames: ['apiToken'],
        success: { jsonPath: 'status', jsonEquals: 'SUCCESS' },
        messageIdPath: 'smsinfo[0].reference_id',
      },
      { token: 'bear', apiToken: 'xyz' },
    ).send(MSG);
    expect(r).toMatchObject({ ok: true, providerRef: 'R9' });
    expect(JSON.parse(last().body)).toEqual({
      msisdn: '01712345678',
      csms_id: 'm-1',
      token: 'xyz',
    });
    expect(last().headers.authorization).toBe('Bearer bear');

    answer = { status: 200, body: 'OK id=abc77' };
    r = await sms(
      { auth: { type: 'header', name: 'X-Api-Key', prefix: 'App ' }, messageIdRegex: 'id=(\\w+)' },
      { apiKey: 'hk' },
    ).send(MSG);
    expect(r).toMatchObject({ ok: true, providerRef: 'abc77' });
    expect(last().headers['x-api-key']).toBe('App hk');
  });

  it('a raw JSON body template escapes values; Unicode text adds the unicode fields', async () => {
    answer = { status: 200, body: '{}' };
    await sms({
      bodyType: 'raw',
      rawBody: '{"messages":[{"to":"{{to}}","text":"{{message}}"}]}',
    }).send({ ...MSG, text: 'He said "hi"\nbye' });
    expect(JSON.parse(last().body)).toEqual({
      messages: [{ to: '8801712345678', text: 'He said "hi"\nbye' }],
    });

    const unicode = { mode: 'auto' as const, params: [{ key: 'type', value: 'unicode' }] };
    await sms({ method: 'GET', unicode }).send({ ...MSG, text: 'প্রিয় গ্রাহক' });
    expect(new URL(last().url, gatewayUrl).searchParams.get('type')).toBe('unicode');
    await sms({ method: 'GET', unicode }).send(MSG);
    expect(new URL(last().url, gatewayUrl).searchParams.get('type')).toBeNull();
    await sms({ bodyType: 'form', unicode: { ...unicode, mode: 'always' } }).send(MSG);
    expect(new URLSearchParams(last().body).get('type')).toBe('unicode');
  });

  it('applies the success rule and reports why a send failed', async () => {
    answer = { status: 500, body: 'boom' };
    expect(await sms({}).send(MSG)).toMatchObject({ ok: false, status: 500, error: 'HTTP 500' });
    answer = { status: 200, body: '{"status":"FAILED"}' };
    expect(await sms({ success: { bodyContains: 'SUCCESS' } }).send(MSG)).toMatchObject({
      ok: false,
      error: 'answer did not contain the success text',
    });
    expect(
      await sms({ success: { jsonPath: 'status', jsonEquals: 'OK' } }).send(MSG),
    ).toMatchObject({
      ok: false,
      error: 'answer did not match the success value',
    });
  });

  it('times out, refuses messages longer than allowed, and missing secrets', async () => {
    answer = { status: 200, body: '{}', delayMs: 1500 };
    expect(await sms({ timeoutMs: 1000 }).send(MSG)).toMatchObject({
      ok: false,
      error: 'timeout after 1000 ms',
    });
    answer = { status: 200, body: '{}' };
    expect(await sms({ maxParts: 1 }).send({ ...MSG, text: 'a'.repeat(200) })).toMatchObject({
      ok: false,
      error: 'too_long: 2 parts (max 1)',
    });
    expect(
      await sms({ query: [{ key: 'k', value: '{{secret.apiKey}}' }] }).send(MSG),
    ).toMatchObject({
      ok: false,
      error: 'Secret "apiKey" is not set',
    });
    const r = await new HttpSmsAdapter({ method: 'GET', url: 'http://127.0.0.1:1/x' }, {}).send(
      MSG,
    );
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/^network:/);
  });

  it('reads JSON paths', () => {
    expect(jsonAt({ a: { b: [{ c: 5 }] } }, 'a.b[0].c')).toBe(5);
    expect(jsonAt('x', 'a')).toBeUndefined();
    // Own properties only (P9-08).
    expect(jsonAt({ a: 1 }, '__proto__')).toBeUndefined();
    expect(jsonAt({ a: 1 }, 'constructor.name')).toBeUndefined();
  });
});

describe('presets', () => {
  it.each(SMS_PRESETS.map((p) => [p.key, p] as const))(
    'SMS %s builds a valid request',
    (_, preset) => {
      const config = HttpSmsConfigSchema.parse(preset.config);
      const secrets = Object.fromEntries(
        providerSecretNames('http', config).map((n) => [n, `secret-${n}`]),
      );
      const req = buildSmsRequest(config, secrets, MSG);
      expect(req.url).toMatch(/^https:\/\//);
      expect(`${req.url} ${req.body ?? ''}`).toMatch(/8801712345678|01712345678/);
    },
  );

  it.each(EMAIL_PRESETS.map((p) => [p.key, p] as const))(
    'e-mail %s fills a valid setup',
    (_, preset) => {
      const parsed = SmtpConfigSchema.safeParse({
        host: 'h',
        ...preset.config,
        fromAddress: 'a@b.co',
      });
      expect(parsed.success).toBe(true);
    },
  );

  it('have unique keys', () => {
    const keys = [...EMAIL_PRESETS, ...SMS_PRESETS].map((p) => `${p.channel}:${p.key}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

// ---------------------------------------------------------------------- a local SMTP server

let smtpServer: TcpServer;
let smtpPort: number;
const smtpMail: { from?: string; to?: string; data?: string; auth?: string } = {};

beforeAll(async () => {
  smtpServer = createTcpServer((socket) => {
    let inData = false;
    let data = '';
    socket.write('220 test ESMTP\r\n');
    socket.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\r\n')) {
        if (inData) {
          if (line === '.') {
            inData = false;
            smtpMail.data = data;
            socket.write('250 2.0.0 Ok: queued as Q123\r\n');
          } else data += `${line}\n`;
          continue;
        }
        if (!line) continue;
        if (/^EHLO/i.test(line)) socket.write('250-test\r\n250-AUTH PLAIN\r\n250 OK\r\n');
        else if (/^AUTH PLAIN/i.test(line)) {
          smtpMail.auth = Buffer.from(line.split(' ')[2] ?? '', 'base64').toString();
          socket.write('235 2.7.0 Authentication successful\r\n');
        } else if (/^MAIL FROM/i.test(line)) {
          smtpMail.from = line;
          socket.write('250 OK\r\n');
        } else if (/^RCPT TO/i.test(line)) {
          smtpMail.to = line;
          socket.write(line.includes('reject@') ? '550 5.1.1 No such user\r\n' : '250 OK\r\n');
        } else if (/^DATA/i.test(line)) {
          inData = true;
          data = '';
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (/^QUIT/i.test(line)) socket.end('221 Bye\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  await new Promise<void>((r) => smtpServer.listen(0, '127.0.0.1', r));
  smtpPort = (smtpServer.address() as AddressInfo).port;
});
afterAll(() => {
  smtpServer?.close();
});

describe('SMTP adapter', () => {
  const config = () => ({
    host: '127.0.0.1',
    port: smtpPort,
    security: 'none' as const,
    username: 'mailer@nexus.test',
    fromAddress: 'no-reply@nexus.test',
    fromName: 'Nexus Homes',
  });

  it('sends through the server with authentication', async () => {
    const r = await new SmtpAdapter(config(), { password: 'pw-123456' }).send({
      channel: 'email',
      to: 'buyer@example.com',
      subject: 'Receipt',
      text: 'Hello',
      html: '<p>Hello</p>',
      messageId: 'm-9',
    });
    expect(r.ok).toBe(true);
    expect(r.response).toContain('Q123');
    expect(smtpMail.auth).toBe('\u0000mailer@nexus.test\u0000pw-123456');
    expect(smtpMail.to).toContain('buyer@example.com');
    expect(smtpMail.data).toContain('X-Nexus-Message-ID: m-9');
    expect(smtpMail.data).toContain('Subject: Receipt');
  });

  it('reports a refusal without the password', async () => {
    const r = await new SmtpAdapter(config(), { password: 'pw-123456' }).send({
      channel: 'email',
      to: 'reject@example.com',
      text: 'x',
      messageId: 'm-10',
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/550/);
    expect(r.error).not.toContain('pw-123456');
  });
});

describe('failover', () => {
  const adapter = (ok: boolean, ref = 'r'): ProviderAdapter => ({
    channel: 'sms',
    send: () =>
      Promise.resolve(
        ok ? { ok, providerRef: ref, durationMs: 1 } : { ok, error: 'down', durationMs: 1 },
      ),
  });
  it('tries providers in order until one delivers', async () => {
    const r = await deliverWithFailover(
      [
        { id: 'a', adapter: adapter(false) },
        { id: 'b', adapter: adapter(true, 'B1') },
        { id: 'c', adapter: adapter(true, 'C1') },
      ],
      MSG,
    );
    expect(r).toMatchObject({ ok: true, providerId: 'b', providerRef: 'B1' });
    expect(r.attempts.map((a) => a.providerId)).toEqual(['a', 'b']);
  });
  it('fails with every reason, or no_provider', async () => {
    const thrower: ProviderAdapter = {
      channel: 'sms',
      send: () => Promise.reject(new Error('crash')),
    };
    const r = await deliverWithFailover(
      [
        { id: 'a', adapter: adapter(false) },
        { id: 'b', adapter: thrower },
      ],
      MSG,
    );
    expect(r).toMatchObject({ ok: false, providerId: 'b', error: 'down · crash' });
    expect(await deliverWithFailover([], MSG)).toMatchObject({ ok: false, error: 'no_provider' });
  });
  it('creates adapters from stored providers', () => {
    expect(
      createAdapter({
        id: 'p',
        kind: 'http',
        config: { method: 'GET', url: 'https://x.y/z' },
        secrets: {},
      }).channel,
    ).toBe('sms');
    expect(
      createAdapter({
        id: 'p',
        kind: 'smtp',
        config: { host: 'h', port: 25, security: 'none', fromAddress: 'a@b.co' },
        secrets: {},
      }).channel,
    ).toBe('email');
  });
});
