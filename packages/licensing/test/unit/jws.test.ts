// Compact JWS (P3-03): sign/verify with Ed25519, tampering, unknown kid, type binding, rotation.
import { generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { JwsError } from '../../src/index.js';
import { canonicalJson, signJws, verifyDetached, verifyJws } from '../../src/index.js';

const pair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
};
const old = pair();
const next = pair();
const signer = (k: ReturnType<typeof pair>) => (input: Buffer) => sign(null, input, k.privateKey);

describe('JWS', () => {
  it('signs and verifies', async () => {
    const token = await signJws(
      { alg: 'EdDSA', kid: 'lic-1', typ: 'nexus-license+jws' },
      { lid: 'x', n: 1 },
      signer(old),
    );
    expect(token.split('.')).toHaveLength(3);
    expect(verifyJws(token, { 'lic-1': old.publicPem }, 'nexus-license+jws').payload).toEqual({
      lid: 'x',
      n: 1,
    });
  });

  it('refuses tampered payloads, unknown keys, other types and junk', async () => {
    const token = await signJws(
      { alg: 'EdDSA', kid: 'lic-1', typ: 'a' },
      { modules: ['crm'] },
      signer(old),
    );
    const [h, , s] = token.split('.');
    const forged = `${h}.${Buffer.from(JSON.stringify({ modules: ['crm', 'hr_payroll'] })).toString('base64url')}.${s}`;
    const code = (fn: () => unknown) => {
      try {
        fn();
        return 'ok';
      } catch (e) {
        return (e as JwsError).code;
      }
    };
    expect(code(() => verifyJws(forged, { 'lic-1': old.publicPem }))).toBe('bad_signature');
    expect(code(() => verifyJws(token, { 'lic-2': old.publicPem }))).toBe('unknown_kid');
    expect(code(() => verifyJws(token, { 'lic-1': old.publicPem }, 'b'))).toBe('wrong_type');
    expect(code(() => verifyJws('a.b', {}))).toBe('malformed');
    expect(code(() => verifyJws(token, { 'lic-1': next.publicPem }))).toBe('bad_signature');
  });

  it('rotation: tokens of the old kid keep verifying next to the new one', async () => {
    const keys = { 'lic-1': old.publicPem, 'lic-2': next.publicPem };
    const a = await signJws({ alg: 'EdDSA', kid: 'lic-1' }, { v: 1 }, signer(old));
    const b = await signJws({ alg: 'EdDSA', kid: 'lic-2' }, { v: 2 }, signer(next));
    expect(verifyJws(a, keys).payload).toEqual({ v: 1 });
    expect(verifyJws(b, keys).payload).toEqual({ v: 2 });
  });
});

describe('detached signatures over canonical JSON', () => {
  it('is independent of key order and detects changes', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[1,{"x":1,"y":2}]},"b":1}',
    );
    const body = { lid: 'l', nonce: 'n', ts: 't' };
    const signature = sign(null, Buffer.from(canonicalJson(body)), old.privateKey).toString(
      'base64url',
    );
    expect(
      verifyDetached(canonicalJson({ ts: 't', nonce: 'n', lid: 'l' }), signature, old.publicPem),
    ).toBe(true);
    expect(verifyDetached(canonicalJson({ ...body, nonce: 'm' }), signature, old.publicPem)).toBe(
      false,
    );
    expect(verifyDetached('x', 'not-a-signature', 'not a key')).toBe(false);
  });
});
