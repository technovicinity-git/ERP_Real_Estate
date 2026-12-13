// Server-side: the instance's build tag (docs/05 §7, P9-03) — `<runtime version>+<license
// watermark>` from erp-api's `GET /api/v1/build`, rendered by the root layout as
// `<meta name="nexus-build">` so a copied page still says which install it came from. Cached in
// memory for 10 minutes; a slow or absent API never breaks a page: after 1.5 s the page renders
// without the tag, and the API is asked again a minute later.
const TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 1_500;

let cached: { value: string | null; at: number } | null = null;

export async function getBuildTag(): Promise<string | null> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const apiUrl = process.env['ERP_API_URL'] ?? 'http://localhost:4000';
  let value: string | null = null;
  try {
    const res = await fetch(`${apiUrl}/api/v1/build`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    if (res.ok) {
      const body = (await res.json()) as { build?: unknown };
      if (typeof body.build === 'string' && /^[\w.+-]{1,100}$/.test(body.build)) value = body.build;
    }
  } catch {
    // Unreachable API: no tag on this render; retried after a minute.
    cached = { value: null, at: Date.now() - TTL_MS + 60_000 };
    return null;
  }
  cached = { value, at: Date.now() };
  return value;
}
