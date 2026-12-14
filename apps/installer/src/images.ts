// Release images (docs/10 §3–§5): every image is pinned by DIGEST and its cosign signature is
// checked with the release key compiled into this binary before it is pulled or used. A tag only
// helps find the digest; what runs is what the vendor signed.
import {
  imageSigningKeys,
  RegistryClient,
  RELEASE_IMAGES,
  type ReleaseImage,
} from '@nexus/licensing';

import type { EnvFile } from './env-file.js';
import { InstallerError } from './errors.js';

/** The .env variable compose.yaml reads each image from. */
export const IMAGE_ENV: Record<ReleaseImage, string> = {
  'erp-api': 'NEXUS_IMAGE_ERP_API',
  'erp-worker': 'NEXUS_IMAGE_ERP_WORKER',
  'erp-web': 'NEXUS_IMAGE_ERP_WEB',
  agent: 'NEXUS_IMAGE_AGENT',
  pgbouncer: 'NEXUS_IMAGE_PGBOUNCER',
};

export type ImageRefs = Record<ReleaseImage, string>;

export interface RegistryAccess {
  registry: string;
  username: string;
  token: string;
}

export const repository = (image: ReleaseImage) => `nexus/${image}`;

/**
 * The signed images of a release: by digest (from a verified release manifest) or by resolving
 * the version tag. Throws unless every image carries a valid vendor signature.
 */
export async function signedReleaseImages(input: {
  access: RegistryAccess;
  version: string;
  digests?: Partial<Record<ReleaseImage, string>> | undefined;
  client?: RegistryClient;
  keys?: readonly string[];
  production: boolean;
}): Promise<ImageRefs> {
  const client =
    input.client ??
    new RegistryClient({ username: input.access.username, token: input.access.token });
  const keys = input.keys ?? imageSigningKeys(input.production);
  if (!keys.length)
    throw new InstallerError(
      'This installer has no image signing key',
      'Use a release build of the installer (development builds need IMAGE_SIGNING_PUBLIC_KEYS_FILE).',
    );
  const refs = {} as ImageRefs;
  for (const image of RELEASE_IMAGES) {
    const digest =
      input.digests?.[image] ??
      (await client.resolveDigest(input.access.registry, repository(image), input.version));
    const ref = `${input.access.registry}/${repository(image)}@${digest}`;
    const verdict = await client.verify(ref, keys);
    if (!verdict.ok)
      throw new InstallerError(
        `${image} ${input.version} is not signed by the vendor: ${verdict.reason}`,
        'Nothing was changed. Contact support — do not use this image.',
      );
    refs[image] = ref;
  }
  return refs;
}

/** Locally built images (`nexus/<image>:<tag>`) — test and demo installs only, never verified. */
export function localImages(tag: string): ImageRefs {
  if (!/^[\w][\w.-]{0,127}$/.test(tag)) throw new InstallerError(`Not an image tag: ${tag}`);
  return Object.fromEntries(RELEASE_IMAGES.map((i) => [i, `${repository(i)}:${tag}`])) as ImageRefs;
}

export function setImages(env: EnvFile, refs: ImageRefs): void {
  for (const image of RELEASE_IMAGES) env.set(IMAGE_ENV[image], refs[image]);
}

export function imagesOf(env: EnvFile): ImageRefs {
  return Object.fromEntries(RELEASE_IMAGES.map((i) => [i, env.require(IMAGE_ENV[i])])) as ImageRefs;
}
