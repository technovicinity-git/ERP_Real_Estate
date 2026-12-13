// The private registry, as the agent and the installer read it (docs/05 §1, §2.1 step 6, 10 §5; P9-04): the
// install's pull token (issued and revoked by the control plane) signs in through the registry's
// token service; image signatures are read from the registry and checked with the release keys
// before an image is used. An unsigned or wrongly signed image is refused.
import { createHash } from 'node:crypto';

import {
  type ImageVerdict,
  parseImageRef,
  SIGNATURE_ANNOTATION,
  type SignatureLayer,
  signatureTag,
  SIMPLE_SIGNING_MEDIA_TYPE,
  verifyImageSignature,
} from './image.js';

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface RegistryCredentials {
  username: string;
  token: string;
}

const MANIFEST_TYPES = [
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

/** Any image manifest, including multi-platform indexes (what a tag may point at). */
const ANY_MANIFEST_TYPES = [
  MANIFEST_TYPES,
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
].join(', ');

/** `Bearer realm="…",service="…",scope="…"` → its fields. */
export function parseChallenge(header: string): Record<string, string> | null {
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m) return null;
  const out: Record<string, string> = {};
  for (const part of m[1]!.matchAll(/(\w+)="([^"]*)"/g)) out[part[1]!] = part[2]!;
  return out['realm'] ? out : null;
}

export class RegistryClient {
  private readonly tokens = new Map<string, string>();

  constructor(
    private readonly credentials: RegistryCredentials | null,
    private readonly fetchFn: FetchLike = (url, init) => fetch(url, init),
    private readonly scheme: 'https' | 'http' = 'https',
  ) {}

  /** GET with the registry's token flow: a 401 challenge is answered once with a bearer token. */
  private async get(registry: string, path: string, accept?: string) {
    const url = `${this.scheme}://${registry}/v2/${path}`;
    const headers = (auth?: string): Record<string, string> => ({
      ...(accept ? { accept } : {}),
      ...(auth ? { authorization: auth } : {}),
    });
    const cached = this.tokens.get(registry);
    let res = await this.fetchFn(url, {
      headers: headers(cached ? `Bearer ${cached}` : undefined),
    });
    if (res.status === 401) {
      const challenge = parseChallenge(res.headers.get('www-authenticate') ?? '');
      if (!challenge) throw new Error(`${registry} asked to sign in without a token service`);
      const q = new URLSearchParams();
      if (challenge['service']) q.set('service', challenge['service']);
      if (challenge['scope']) q.set('scope', challenge['scope']);
      const basic = this.credentials
        ? `Basic ${Buffer.from(`${this.credentials.username}:${this.credentials.token}`).toString('base64')}`
        : undefined;
      const tokenRes = await this.fetchFn(`${challenge['realm']}?${q.toString()}`, {
        headers: basic ? { authorization: basic } : {},
      });
      if (!tokenRes.ok)
        throw new Error(`The registry refused this install's pull token (${tokenRes.status})`);
      const body = JSON.parse(Buffer.from(await tokenRes.arrayBuffer()).toString('utf8')) as {
        token?: string;
        access_token?: string;
      };
      const token = body.token ?? body.access_token;
      if (!token) throw new Error('The registry token service sent no token');
      this.tokens.set(registry, token);
      res = await this.fetchFn(url, { headers: headers(`Bearer ${token}`) });
    }
    return res;
  }

  /**
   * The digest a tag points at (`registry/repo:tag` → `sha256:…`): the installer pins images by
   * digest and then checks the signature of that digest (P9-05).
   */
  async resolveDigest(registry: string, repository: string, tag: string): Promise<string> {
    if (!/^[\w][\w.-]{0,127}$/.test(tag)) throw new Error(`Not an image tag: ${tag}`);
    const res = await this.get(registry, `${repository}/manifests/${tag}`, ANY_MANIFEST_TYPES);
    if (res.status === 404) throw new Error(`${registry}/${repository}:${tag} does not exist`);
    if (!res.ok) throw new Error(`The registry answered ${res.status} for ${repository}:${tag}`);
    const header = res.headers.get('docker-content-digest');
    const digest =
      header ??
      `sha256:${createHash('sha256')
        .update(Buffer.from(await res.arrayBuffer()))
        .digest('hex')}`;
    if (!/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error(`Unexpected digest ${digest}`);
    return digest;
  }

  /** The cosign signature layers of an image (none when it has no signature). */
  async signatureLayers(ref: string): Promise<SignatureLayer[]> {
    const image = parseImageRef(ref);
    const res = await this.get(
      image.registry,
      `${image.repository}/manifests/${signatureTag(image.digest)}`,
      MANIFEST_TYPES,
    );
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`The registry answered ${res.status} for the image signature`);
    const manifest = JSON.parse(Buffer.from(await res.arrayBuffer()).toString('utf8')) as {
      layers?: { mediaType?: string; digest?: string; annotations?: Record<string, string> }[];
    };
    const layers: SignatureLayer[] = [];
    for (const layer of manifest.layers ?? []) {
      if (layer.mediaType !== SIMPLE_SIGNING_MEDIA_TYPE || !layer.digest) continue;
      const blob = await this.get(image.registry, `${image.repository}/blobs/${layer.digest}`);
      if (!blob.ok) throw new Error(`The registry answered ${blob.status} for a signature payload`);
      layers.push({
        payload: Buffer.from(await blob.arrayBuffer()),
        digest: layer.digest,
        signature: layer.annotations?.[SIGNATURE_ANNOTATION],
      });
    }
    return layers;
  }

  /** Whether the image (by digest) carries a valid release signature. */
  async verify(ref: string, keys: readonly string[]): Promise<ImageVerdict> {
    try {
      const image = parseImageRef(ref);
      const layers = await this.signatureLayers(ref);
      return verifyImageSignature({ digest: image.digest, layers, keys });
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
}
