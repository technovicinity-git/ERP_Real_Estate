// The agent's state folder (05 §4): the install id, the agent's Ed25519 key pair (private key
// mode 600, generated at install), the signed license and the latest signed heartbeat answer.
// Writes are atomic (temp file + rename) so erp-api never reads half a file.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { canonicalJson, readOrCreateInstallId, STATE_FILES } from '@nexus/licensing';

const AGENT_KEY = 'agent.key.pem';
const AGENT_PUB = 'agent.pub.pem';
const PACKAGE_VERSION = 'package-version';

export class AgentState {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    // The install id must exist before anyone computes the fingerprint (it is a factor).
    this.installId();
  }

  private path(name: string) {
    return join(this.dir, name);
  }

  read(name: string): string | null {
    try {
      return readFileSync(this.path(name), 'utf8').trim() || null;
    } catch {
      return null;
    }
  }

  /** Atomic write: readers see the old or the new file, never a partial one. */
  write(name: string, content: string, mode = 0o644): void {
    const tmp = this.path(`.${name}.${process.pid}.tmp`);
    writeFileSync(tmp, `${content}\n`, { mode });
    renameSync(tmp, this.path(name));
  }

  installId(): string {
    return readOrCreateInstallId(this.path(STATE_FILES.installId));
  }

  /** The agent key pair; created on first use (the installer normally does it at install). */
  agentKey(): { privateKey: KeyObject; publicPem: string } {
    if (!existsSync(this.path(AGENT_KEY))) {
      const { privateKey, publicKey } = generateKeyPairSync('ed25519');
      this.write(
        AGENT_KEY,
        privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim(),
        0o600,
      );
      this.write(AGENT_PUB, publicKey.export({ type: 'spki', format: 'pem' }).toString().trim());
    }
    const privateKey = createPrivateKey(readFileSync(this.path(AGENT_KEY)));
    const publicPem = createPublicKey(privateKey)
      .export({ type: 'spki', format: 'pem' })
      .toString();
    return { privateKey, publicPem };
  }

  /** Detached signature of `canonicalJson(body)` with the agent key (base64url). */
  signBody(body: unknown): string {
    return sign(null, Buffer.from(canonicalJson(body)), this.agentKey().privateKey).toString(
      'base64url',
    );
  }

  license(): string | null {
    return this.read(STATE_FILES.license);
  }

  saveLicense(token: string): void {
    this.write(STATE_FILES.license, token);
  }

  saveHeartbeat(token: string): void {
    this.write(STATE_FILES.heartbeat, token);
  }

  /** The last package version this agent installed (0 = none). */
  packageVersion(): number {
    return Number(this.read(PACKAGE_VERSION) ?? '0') || 0;
  }

  savePackageVersion(version: number): void {
    this.write(PACKAGE_VERSION, String(version));
  }
}
