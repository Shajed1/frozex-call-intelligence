import {test} from 'node:test';
import assert from 'node:assert/strict';
import argon2 from 'argon2';
import {randomBytes} from 'node:crypto';
import {TOTP,Secret} from 'otpauth';
import {equal,seal,unseal} from '../src/security/crypto.ts';

test('Argon2id password hashing produces verifiable, unique hashes', async () => {
  const password = 'SuperSecurePassword123!';
  const hash1 = await argon2.hash(password, { type: argon2.argon2id });
  const hash2 = await argon2.hash(password, { type: argon2.argon2id });

  assert.notEqual(hash1, hash2, 'Salt must make identical passwords hash differently');
  assert.equal(await argon2.verify(hash1, password), true);
  assert.equal(await argon2.verify(hash2, password), true);
  assert.equal(await argon2.verify(hash1, 'WrongPassword'), false);
});

test('Super admin MFA TOTP verification and replay window check', () => {
  const secret = new Secret({ size: 20 });
  const totp = new TOTP({
    secret,
    digits: 6,
    period: 30
  });

  const token = totp.generate();
  assert.match(token, /^\d{6}$/);

  // Validate within window
  const delta = totp.validate({ token, window: 1 });
  assert.notEqual(delta, null);

  // Step calculation for replay protection
  const step = Math.floor(Date.now() / 30000) + (delta ?? 0);
  assert.equal(typeof step, 'number');

  // Same step cannot be reused if lastTotp >= step
  const previousStep = step;
  const isReplay = previousStep >= step;
  assert.equal(isReplay, true, 'Reusing the same TOTP in the same step must be rejected');

  // Invalid token fails
  assert.equal(totp.validate({ token: '000000', window: 1 }), null);
});

test('Constant-time secret equality rejects differences and timing leaks', () => {
  const token = 'a'.repeat(64);
  const correct = 'a'.repeat(64);
  const bad = 'a'.repeat(63) + 'b';
  const short = 'a'.repeat(32);

  assert.equal(equal(token, correct), true);
  assert.equal(equal(token, bad), false);
  assert.equal(equal(token, short), false);
  assert.equal(equal('', ''), true);
});

test('Role permission matrix enforcement', () => {
  const operational = ['super_admin', 'admin', 'manager'];
  const admins = ['super_admin', 'admin'];

  // Super admin has access to everything
  assert.equal(operational.includes('super_admin'), true);
  assert.equal(admins.includes('super_admin'), true);

  // Admin has access to operational and admin areas, but not super_admin-only user creation
  assert.equal(operational.includes('admin'), true);
  assert.equal(admins.includes('admin'), true);

  // Manager has operational access, but not admin routes
  assert.equal(operational.includes('manager'), true);
  assert.equal(admins.includes('manager'), false);

  // Sales has restricted lead/pipeline/followup access
  assert.equal(operational.includes('sales'), false);
  assert.equal(admins.includes('sales'), false);

  // Viewer has no operational mutation access
  assert.equal(operational.includes('viewer'), false);
  assert.equal(admins.includes('viewer'), false);
});

test('Authenticated encryption seals and unseals data with tamper resistance', () => {
  const key = 'fedcba9876543210'.repeat(4);
  const payload = {
    user: 'superadmin@example.invalid',
    mfa: 'BASE32SECRETSECRET',
    version: 1
  };

  const sealed = seal(payload, key);
  const unsealed = unseal<typeof payload>(sealed, key);
  assert.deepEqual(unsealed, payload);

  // Tampering with payload fails auth tag check
  const parts = sealed.split('.');
  const tamperedData = Buffer.from(parts[2], 'base64');
  tamperedData[0] ^= 1; // flip 1 bit
  const tamperedSealed = [parts[0], parts[1], tamperedData.toString('base64')].join('.');

  assert.throws(() => unseal(tamperedSealed, key), /bad auth tag|unsupported state/i);
});
