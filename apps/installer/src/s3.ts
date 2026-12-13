// A small S3 client for offsite backup copies (docs/10 §6; P9-07): AWS Signature V4, path-style
// or virtual-hosted URLs, so any S3-compatible bucket works (AWS, Cloudflare R2, Backblaze B2,
// Wasabi, MinIO/RustFS on the client's own NAS). In-house with fetch + Node crypto — no SDK.
import { createHash, createHmac } from 'node:crypto';

import { InstallerError } from './errors.js';

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  /** Path-style URLs (`https://host/bucket/key`); most S3-compatible services want them. */
  pathStyle: boolean;
}

export interface S3Object {
  key: string;
  size: number;
  lastModified: string;
}

const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string) =>
  createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding as SigV4 wants it (unreserved characters only). */
const encode = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export interface SignInput {
  method: string;
  url: URL;
  headers: Record<string, string>;
  payloadHash: string;
  accessKey: string;
  secretKey: string;
  region: string;
  date: Date;
}

/** Adds `x-amz-date`, `x-amz-content-sha256` and `authorization` (SigV4, service s3). */
export function signV4(input: SignInput): Record<string, string> {
  const amzDate = input.date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v])),
    host: input.url.host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': input.payloadHash,
  };
  const names = Object.keys(headers).sort();
  const query = [...input.url.searchParams.entries()]
    .map(([k, v]) => [encode(k), encode(v)] as const)
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const path = input.url.pathname
    .split('/')
    .map((s) => encode(decodeURIComponent(s)))
    .join('/');
  const canonical = [
    input.method,
    path || '/',
    query,
    ...names.map((n) => `${n}:${headers[n]!.trim().replace(/\s+/g, ' ')}`),
    '',
    names.join(';'),
    input.payloadHash,
  ].join('\n');
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  let key: Buffer = hmac(`AWS4${input.secretKey}`, day);
  for (const part of [input.region, 's3', 'aws4_request']) key = hmac(key, part);
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

const tag = (xml: string, name: string) =>
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- the tag name is a fixed literal at every call site
  [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map((m) =>
    m[1]!
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'"),
  );

export class S3Client {
  constructor(
    private readonly c: S3Config,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!/^https?:\/\//.test(c.endpoint))
      throw new InstallerError('The S3 endpoint must be an http(s) URL');
  }

  private url(key: string, query: Record<string, string> = {}): URL {
    const base = new URL(this.c.endpoint);
    const objectPath = key
      ? `/${key
          .split('/')
          .map((s) => encode(s))
          .join('/')}`
      : '/';
    const url = this.c.pathStyle
      ? new URL(
          `${base.origin}${base.pathname.replace(/\/$/, '')}/${encode(this.c.bucket)}${key ? objectPath : '/'}`,
        )
      : new URL(`${base.protocol}//${this.c.bucket}.${base.host}${objectPath}`);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return url;
  }

  async request(
    method: string,
    key: string,
    opts: { query?: Record<string, string>; body?: Buffer; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const url = this.url(key, opts.query);
    const headers = signV4({
      method,
      url,
      headers: {
        ...(opts.headers ?? {}),
        ...(opts.body ? { 'content-length': String(opts.body.length) } : {}),
      },
      payloadHash: opts.body ? sha256(opts.body) : EMPTY_SHA256,
      accessKey: this.c.accessKey,
      secretKey: this.c.secretKey,
      region: this.c.region,
      date: this.now(),
    });
    delete headers.host;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        ...(opts.body ? { body: new Uint8Array(opts.body) } : {}),
      });
    } catch (error) {
      throw new InstallerError(
        `The backup bucket cannot be reached (${url.host}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) {
      const text = await res.text().catch(() => '');
      const code = tag(text, 'Code')[0] ?? res.statusText;
      throw new InstallerError(
        `Backup bucket: ${method} ${key || '/'} failed — ${res.status} ${code}`,
      );
    }
    return res;
  }

  async put(key: string, body: Buffer): Promise<void> {
    await this.request('PUT', key, { body });
  }

  /**
   * Uploads an object made of `parts` pieces (`part(i)`, each ≥ 5 MiB but the last): one PUT
   * for a single piece, a multipart upload otherwise (aborted on failure).
   */
  async upload(key: string, parts: number, part: (index: number) => Buffer): Promise<void> {
    if (parts <= 1) return this.put(key, part(0));
    const created = await (await this.request('POST', key, { query: { uploads: '' } })).text();
    const uploadId = tag(created, 'UploadId')[0];
    if (!uploadId) throw new InstallerError('Backup bucket: no multipart upload id');
    const etags: string[] = [];
    try {
      for (let i = 0; i < parts; i++) {
        const res = await this.request('PUT', key, {
          query: { partNumber: String(i + 1), uploadId },
          body: part(i),
        });
        etags.push(res.headers.get('etag') ?? '');
      }
      const xml = `<CompleteMultipartUpload>${etags
        .map((e, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${e}</ETag></Part>`)
        .join('')}</CompleteMultipartUpload>`;
      await this.request('POST', key, { query: { uploadId }, body: Buffer.from(xml) });
    } catch (error) {
      await this.request('DELETE', key, { query: { uploadId } }).catch(() => undefined);
      throw error;
    }
  }

  async get(key: string): Promise<Response> {
    return this.request('GET', key);
  }

  async delete(key: string): Promise<void> {
    await this.request('DELETE', key);
  }

  async list(prefix: string): Promise<S3Object[]> {
    const out: S3Object[] = [];
    let token: string | undefined;
    do {
      const xml = await (
        await this.request('GET', '', {
          query: { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) },
        })
      ).text();
      for (const block of tag(xml, 'Contents'))
        out.push({
          key: tag(block, 'Key')[0] ?? '',
          size: Number(tag(block, 'Size')[0] ?? 0),
          lastModified: tag(block, 'LastModified')[0] ?? '',
        });
      token =
        tag(xml, 'IsTruncated')[0] === 'true' ? tag(xml, 'NextContinuationToken')[0] : undefined;
    } while (token);
    return out;
  }
}
