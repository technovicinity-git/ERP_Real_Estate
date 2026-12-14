// The license server client (docs/05 §4, 07 §5): activation, signed heartbeats, config packages,
// runtime update offers and their outcome (10 §5, P9-06), user feedback (P9-13).
// Requests that need no secret carry the agent's signature (header X-Agent-Signature over the
// canonical JSON of the body, or of {method, path, lid, ts, nonce} for GETs).
import { randomBytes } from 'node:crypto';

import {
  type ActivateRequest,
  ActivateResponseSchema,
  AGENT_SIGNATURE_HEADER,
  type ForwardFeedbackRequest,
  type HeartbeatRequest,
} from '@nexus/licensing';
import { z } from 'zod';

import type { AgentState } from './state.js';

export class ControlPlaneError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'ControlPlaneError';
  }
}

export const newNonce = () => randomBytes(18).toString('base64url');

const PackageAnswerSchema = z.object({ version: z.number().int(), package: z.string() });
const ReleaseAnswerSchema = z.object({
  version: z.string(),
  release: z.string(),
  changelog: z.string(),
});

export interface ControlPlaneClientOptions {
  baseUrl: string;
  state: AgentState;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class ControlPlaneClient {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly opts: ControlPlaneClientOptions) {
    this.fetchFn = opts.fetch ?? fetch;
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    init: { body?: unknown; headers?: Record<string, string> } = {},
  ) {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.opts.baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000),
      });
    } catch (error) {
      throw new ControlPlaneError(
        `Cannot reach the license server: ${error instanceof Error ? error.message : String(error)}`,
        null,
        null,
      );
    }
    if (res.status === 204) return null;
    const text = await res.text();
    const json: unknown = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ControlPlaneError(
        err?.message ?? `HTTP ${res.status}`,
        res.status,
        err?.code ?? null,
      );
    }
    return json;
  }

  async activate(input: ActivateRequest) {
    return ActivateResponseSchema.parse(await this.call('POST', '/v1/activate', { body: input }));
  }

  /** Returns the signed answer (JWS) — verified by the caller. */
  async heartbeat(body: HeartbeatRequest): Promise<string> {
    const json = await this.call('POST', '/v1/heartbeat', {
      body,
      headers: { [AGENT_SIGNATURE_HEADER]: this.opts.state.signBody(body) },
    });
    return z.object({ answer: z.string() }).parse(json).answer;
  }

  private signedGetHeaders(path: string, lid: string): Record<string, string> {
    const proof = { method: 'GET', path, lid, ts: new Date().toISOString(), nonce: newNonce() };
    return {
      'X-Agent-Lid': lid,
      'X-Agent-Ts': proof.ts,
      'X-Agent-Nonce': proof.nonce,
      [AGENT_SIGNATURE_HEADER]: this.opts.state.signBody(proof),
    };
  }

  /** The newest published package after `after`, or null (P3-12). */
  async latestPackage(
    instanceId: string,
    lid: string,
    after: number,
  ): Promise<{ version: number; package: string } | null> {
    const path = `/v1/packages/${instanceId}/latest?after=${after}`;
    const json = await this.call('GET', path, { headers: this.signedGetHeaders(path, lid) });
    return json === null ? null : PackageAnswerSchema.parse(json);
  }

  /** Tells the control plane how a package install went (04 §4). */
  async reportPackage(
    instanceId: string,
    body: {
      lid: string;
      version: number;
      status: 'applied' | 'failed';
      error?: string;
      nonce: string;
      ts: string;
    },
  ): Promise<void> {
    await this.call('POST', `/v1/packages/${instanceId}/status`, {
      body,
      headers: { [AGENT_SIGNATURE_HEADER]: this.opts.state.signBody(body) },
    });
  }

  /** The release this install should move to next (signed release manifest), or null. */
  async latestRelease(
    instanceId: string,
    lid: string,
    current: string,
    wanted?: string,
  ): Promise<z.infer<typeof ReleaseAnswerSchema> | null> {
    const q = new URLSearchParams({ current, ...(wanted ? { version: wanted } : {}) });
    const path = `/v1/releases/${instanceId}/latest?${q.toString()}`;
    const json = await this.call('GET', path, { headers: this.signedGetHeaders(path, lid) });
    return json === null ? null : ReleaseAnswerSchema.parse(json);
  }

  /** Tells the control plane how an update went (10 §5). */
  async reportRelease(
    instanceId: string,
    body: {
      lid: string;
      fromVersion: string | null;
      version: string;
      status: 'applied' | 'rolled_back' | 'failed';
      error?: string;
      backupId?: string;
      nonce: string;
      ts: string;
    },
  ): Promise<void> {
    await this.call('POST', `/v1/releases/${instanceId}/status`, {
      body,
      headers: { [AGENT_SIGNATURE_HEADER]: this.opts.state.signBody(body) },
    });
  }

  /** Hands one user feedback item to vendor support (P9-13); a repeat is harmless. */
  async forwardFeedback(instanceId: string, body: ForwardFeedbackRequest): Promise<void> {
    await this.call('POST', `/v1/feedback/${instanceId}`, {
      body,
      headers: { [AGENT_SIGNATURE_HEADER]: this.opts.state.signBody(body) },
    });
  }
}
