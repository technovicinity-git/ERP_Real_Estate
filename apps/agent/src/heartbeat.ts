// One heartbeat (docs/05 §4, P3-06): usage + install identity, signed with the agent key; the
// answer must verify (license keys, `nexus-heartbeat+jws`), belong to this license and echo our
// nonce — only then is it stored for erp-api (which re-verifies it). A renewed license is
// verified and installed. When the server can't be reached nothing changes: erp-api's grace
// period runs from the last good answer, then read-only (05 §3.3).
import {
  HEARTBEAT_JWS_TYPE,
  type HeartbeatAnswer,
  HeartbeatAnswerSchema,
  LICENSE_JWS_TYPE,
  LicensePayloadSchema,
  type PublicKeySet,
  verifyJws,
} from '@nexus/licensing';

import { type ControlPlaneClient, ControlPlaneError, newNonce } from './control-plane.js';
import type { AgentState } from './state.js';
import type { Usage } from './usage.js';

export interface HeartbeatDeps {
  state: AgentState;
  client: ControlPlaneClient;
  keys: PublicKeySet;
  /** The install's fingerprint (computed like erp-api does). */
  fingerprint: string;
  usage: () => Promise<Usage>;
  runtimeVersion: string;
  packageVersion: () => number | null;
  /** Integrity self-check summary (05 §6, P9-02), sent so the vendor sees a failure. */
  integrity?: () => Promise<{
    status: 'ok' | 'failed';
    failedSince: string | null;
    problems: string[];
  }>;
  now?: () => Date;
}

export type HeartbeatOutcome =
  | { ok: true; answer: HeartbeatAnswer; licenseRenewed: boolean }
  | {
      ok: false;
      reason: 'not_activated' | 'unreachable' | 'refused' | 'bad_answer';
      message: string;
    };

export async function heartbeatOnce(deps: HeartbeatDeps): Promise<HeartbeatOutcome> {
  const now = deps.now ?? (() => new Date());
  const token = deps.state.license();
  if (!token)
    return {
      ok: false,
      reason: 'not_activated',
      message: 'No license installed — run `activate` first',
    };
  const license = LicensePayloadSchema.parse(verifyJws(token, deps.keys, LICENSE_JWS_TYPE).payload);
  if (!license.installId)
    return { ok: false, reason: 'not_activated', message: 'The license is not activated' };
  const usage = await deps.usage();
  const nonce = newNonce();
  const body = {
    lid: license.lid,
    installId: deps.state.installId(),
    fingerprint: deps.fingerprint,
    version: deps.runtimeVersion,
    packageVersion: deps.packageVersion(),
    ...usage,
    ...(deps.integrity ? { integrity: await deps.integrity() } : {}),
    nonce,
    ts: now().toISOString(),
  };
  let answerToken: string;
  try {
    answerToken = await deps.client.heartbeat(body);
  } catch (error) {
    if (error instanceof ControlPlaneError && error.status === null)
      return { ok: false, reason: 'unreachable', message: error.message };
    return {
      ok: false,
      reason: 'refused',
      message: error instanceof Error ? error.message : String(error),
    };
  }
  let answer: HeartbeatAnswer;
  try {
    answer = HeartbeatAnswerSchema.parse(
      verifyJws(answerToken, deps.keys, HEARTBEAT_JWS_TYPE).payload,
    );
  } catch (error) {
    return {
      ok: false,
      reason: 'bad_answer',
      message: `The answer did not verify: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (answer.lid !== license.lid || answer.nonce !== nonce)
    return { ok: false, reason: 'bad_answer', message: 'The answer belongs to another request' };

  let licenseRenewed = false;
  if (answer.status === 'renewed' && answer.newLicense) {
    const renewed = LicensePayloadSchema.parse(
      verifyJws(answer.newLicense, deps.keys, LICENSE_JWS_TYPE).payload,
    );
    if (renewed.instanceId !== license.instanceId)
      return {
        ok: false,
        reason: 'bad_answer',
        message: 'The renewed license is for another instance',
      };
    deps.state.saveLicense(answer.newLicense);
    licenseRenewed = true;
  }
  deps.state.saveHeartbeat(answerToken);
  return { ok: true, answer, licenseRenewed };
}
