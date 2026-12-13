// Short-lived signed download URLs (docs/09 §4, P1-08). The signature is the credential of the
// content route: HMAC-SHA256 over file, expiry, disposition and the user it was issued to (who
// is then on the audit row), under a key derived from AUTH_SECRET_KEY for this purpose only.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type Disposition = 'attachment' | 'inline';

export interface FileLink {
  fileId: string;
  userId: string;
  disposition: Disposition;
  /** Unix seconds. */
  exp: number;
}

export const LINK_TTL_SECONDS = 300;

export class FileLinkSigner {
  private readonly key: Buffer;

  constructor(secret: Buffer) {
    this.key = createHmac('sha256', secret).update('nexus:file-url:v1').digest();
  }

  private mac(link: FileLink): string {
    return createHmac('sha256', this.key)
      .update(`${link.fileId}|${link.exp}|${link.disposition}|${link.userId}`)
      .digest('base64url');
  }

  sign(link: FileLink): string {
    return this.mac(link);
  }

  /** True when `sig` was issued for exactly this link and it hasn't expired. */
  verify(link: FileLink, sig: string, nowSeconds: number): boolean {
    if (!Number.isSafeInteger(link.exp) || link.exp < nowSeconds) return false;
    const expected = Buffer.from(this.mac(link));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
