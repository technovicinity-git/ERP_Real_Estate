// An in-memory S3 for tests: PUT/GET/DELETE objects, ListObjectsV2 (2 keys per page, so paging is
// exercised) and multipart uploads. Checks every request is SigV4-signed and that the declared
// payload hash matches the body.
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeS3 {
  url: string;
  objects: Map<string, Buffer>;
  requests: string[];
  close(): Promise<void>;
}

export async function startFakeS3(bucket = 'backups'): Promise<FakeS3> {
  const objects = new Map<string, Buffer>();
  const uploads = new Map<string, Map<number, Buffer>>();
  const requests: string[] = [];
  let n = 0;
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url ?? '/', 'http://x');
      const parts = url.pathname.split('/').slice(1);
      const key = parts.slice(1).map(decodeURIComponent).join('/');
      requests.push(`${req.method} ${key}${url.search}`);
      const fail = (status: number, code: string) => {
        res.writeHead(status, { 'content-type': 'application/xml' });
        res.end(`<Error><Code>${code}</Code></Error>`);
      };
      if (!String(req.headers.authorization ?? '').startsWith('AWS4-HMAC-SHA256 Credential='))
        return fail(403, 'AccessDenied');
      if (req.headers['x-amz-content-sha256'] !== createHash('sha256').update(body).digest('hex'))
        return fail(400, 'XAmzContentSHA256Mismatch');
      if (parts[0] !== bucket) return fail(404, 'NoSuchBucket');
      const q = url.searchParams;
      if (req.method === 'GET' && !key && q.get('list-type') === '2') {
        const all = [...objects.keys()].filter((k) => k.startsWith(q.get('prefix') ?? '')).sort();
        const start = Number(q.get('continuation-token') ?? 0);
        const page = all.slice(start, start + 2);
        const more = start + 2 < all.length;
        res.writeHead(200, { 'content-type': 'application/xml' });
        return res.end(
          `<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ''}${page
            .map(
              (k) =>
                `<Contents><Key>${k.replace(/&/g, '&amp;')}</Key><Size>${objects.get(k)!.length}</Size><LastModified>2026-12-13T00:00:00.000Z</LastModified></Contents>`,
            )
            .join('')}</ListBucketResult>`,
        );
      }
      if (req.method === 'POST' && q.has('uploads')) {
        const id = `up-${++n}`;
        uploads.set(id, new Map());
        res.writeHead(200);
        return res.end(
          `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
        );
      }
      if (req.method === 'PUT' && q.has('uploadId')) {
        const up = uploads.get(q.get('uploadId')!);
        if (!up) return fail(404, 'NoSuchUpload');
        up.set(Number(q.get('partNumber')), body);
        res.writeHead(200, { etag: `"etag-${q.get('partNumber')}"` });
        return res.end();
      }
      if (req.method === 'POST' && q.has('uploadId')) {
        const up = uploads.get(q.get('uploadId')!);
        if (!up) return fail(404, 'NoSuchUpload');
        const order = [...body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((m) =>
          Number(m[1]),
        );
        objects.set(key, Buffer.concat(order.map((p) => up.get(p)!)));
        uploads.delete(q.get('uploadId')!);
        res.writeHead(200);
        return res.end('<CompleteMultipartUploadResult/>');
      }
      if (req.method === 'DELETE' && q.has('uploadId')) {
        uploads.delete(q.get('uploadId')!);
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'PUT') {
        objects.set(key, body);
        res.writeHead(200, { etag: '"x"' });
        return res.end();
      }
      if (req.method === 'GET') {
        const obj = objects.get(key);
        if (!obj) return fail(404, 'NoSuchKey');
        res.writeHead(200, { 'content-length': obj.length });
        return res.end(obj);
      }
      if (req.method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204);
        return res.end();
      }
      fail(400, 'NotImplemented');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    objects,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
