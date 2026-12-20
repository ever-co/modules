// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

'use strict';

require('reflect-metadata');
const { test: nodeTest } = require('node:test');
const assert = require('node:assert/strict');

// `node --test` has no global test; the repository's jest run does.
const test = globalThis.test ?? nodeTest;

const {
  OtpModule,
  OtpService,
  otpEntityMappings,
  otpManifest,
  otpPublicErrorRules,
  OTP_ENROLLMENT_TABLE,
  OTP_RECOVERY_TABLE,
  OTP_MAX_RECOVERY_CODES,
} = require('../dist/index.cjs');
const { createExecutionContext } = require('@ever-co/nestjs-context');

// RFC 6238 Appendix B rows, the same material as primitives/spec/otp/vectors/examples.json.
const STEP_0 = { epochMs: 0, code: '755224', step: 0 };
const STEP_1 = { epochMs: 59000, code: '287082', step: 1 };
const STEP_2 = { epochMs: 60000, code: '359152', step: 2 };
const STEP_37037036 = { epochMs: 1111111109000, code: '081804', step: 37037036 };
const STEP_37037037 = { epochMs: 1111111111000, code: '050471', step: 37037037 };
const RFC_KEY = new TextEncoder().encode('12345678901234567890');
const ID = 'tenant-1|user-1';

function context(overrides = {}) {
  return createExecutionContext({
    tenantId: 'tenant-1',
    actor: { id: 'actor-1', kind: 'user' },
    permissions: ['otp.verify'],
    locale: 'en',
    correlationId: 'corr-1',
    ...overrides,
  });
}

/**
 * The host byte source for these tests: the RFC 6238 key for the 20-byte seed, so the vector
 * codes above are the codes this enrollment actually produces, and distinct bytes per recovery code.
 */
function hostEntropy(start = 1) {
  let value = start;
  return (size) =>
    size === RFC_KEY.length
      ? Uint8Array.from(RFC_KEY)
      : Uint8Array.from({ length: size }, () => (value = (value * 31 + 17) % 251));
}

/** A vault that keeps the seed on its own side and hands the module only an opaque handle. */
function createVault() {
  const seals = new Map();
  let issued = 0;
  return {
    seals,
    protect: async (secret) => {
      issued += 1;
      const envelope = 'seal-' + issued;
      seals.set(envelope, secret);
      return envelope;
    },
    reveal: async (envelope) => {
      if (!seals.has(envelope)) throw new Error('unknown seal');
      return seals.get(envelope);
    },
  };
}

/**
 * The host side of the storage port. It records every value the module hands it, so a test can
 * see exactly what would land in a database, and it applies the conditional writes the port asks for.
 */
function createStore() {
  const enrollments = new Map();
  const digests = new Map();
  const writes = [];
  const seen = { advance: 0, consume: 0 };
  const key = (ctx, userId) => ctx.tenantId + '|' + userId;

  return {
    enrollments,
    digests,
    writes,
    seen,
    insert: async (ctx, { userId, secretEnvelope, recoveryDigests }) => {
      writes.push(secretEnvelope);
      writes.push(...recoveryDigests);
      const id = key(ctx, userId);
      if (enrollments.has(id)) return false;
      enrollments.set(id, { userId, secretEnvelope, lastAcceptedStep: null });
      digests.set(id, [...recoveryDigests]);
      return true;
    },
    load: async (ctx, userId) => {
      const stored = enrollments.get(key(ctx, userId));
      return stored === undefined ? null : { ...stored };
    },
    advance: async (ctx, { userId, expectedStep, acceptedStep }) => {
      seen.advance += 1;
      const id = key(ctx, userId);
      const stored = enrollments.get(id);
      if (stored === undefined || stored.lastAcceptedStep !== expectedStep) return false;
      enrollments.set(id, { ...stored, lastAcceptedStep: acceptedStep });
      return true;
    },
    remove: async (ctx, userId) => {
      const id = key(ctx, userId);
      digests.delete(id);
      return enrollments.delete(id);
    },
    loadRecoveryDigests: async (ctx, userId) => [...(digests.get(key(ctx, userId)) ?? [])],
    replaceRecoveryDigests: async (ctx, { userId, digests: next }) => {
      const id = key(ctx, userId);
      if (!enrollments.has(id)) return false;
      digests.set(id, [...next]);
      writes.push(...next);
      return true;
    },
    consumeRecoveryDigest: async (ctx, { userId, digest }) => {
      seen.consume += 1;
      const id = key(ctx, userId);
      const list = digests.get(id);
      if (!Array.isArray(list)) return false;
      const at = list.indexOf(digest);
      if (at < 0) return false;
      list.splice(at, 1);
      return true;
    },
  };
}

function clock(epochMs) {
  const state = { epochMs };
  return { state, nowEpochMs: () => state.epochMs };
}

function world(options = {}) {
  const store = createStore();
  const vault = options.vault ?? createVault();
  const timer = options.clock ?? clock(options.epochMs ?? STEP_1.epochMs);
  const service = new OtpService({
    issuer: 'Ever Example',
    entropy: options.entropy ?? hostEntropy(),
    clock: timer,
    vault,
    store,
    ...(options.recoveryCodes === undefined ? {} : { recoveryCodes: options.recoveryCodes }),
  });
  return { service, store, vault, timer, ctx: options.ctx ?? context() };
}

function ruleFor(code) {
  return otpPublicErrorRules.find((rule) => rule.code === code);
}

async function rejects(call, code) {
  await assert.rejects(call, (error) => {
    assert.equal(error.name, 'DomainError', 'the module reports typed domain errors');
    assert.equal(error.code, code);
    assert.ok(ruleFor(code), 'code ' + code + ' needs a public error rule');
    return true;
  });
}

function enroll(service, ctx, input = {}) {
  return service.enroll(ctx, { userId: 'user-1', accountName: 'user@example.test', ...input });
}

function setRow(store, row) {
  store.enrollments.set(ID, { ...store.enrollments.get(ID), ...row });
}

test('accepts the current step at the 59 second boundary and the next step from 60000', async () => {
  const boundary = world({ epochMs: 59999 });
  await enroll(boundary.service, boundary.ctx);
  const last = await boundary.service.verify(boundary.ctx, { userId: 'user-1', code: STEP_1.code });
  assert.equal(last.acceptedStep, 1, '59999 ms is still step 1');
  assert.equal(boundary.store.enrollments.get(ID).lastAcceptedStep, 1);

  const next = world({ epochMs: 60000 });
  await enroll(next.service, next.ctx);
  const advanced = await next.service.verify(next.ctx, { userId: 'user-1', code: STEP_2.code });
  assert.equal(advanced.acceptedStep, 2, '60000 ms is step 2');

  const carried = world({ epochMs: 60000 });
  await enroll(carried.service, carried.ctx);
  const previous = await carried.service.verify(carried.ctx, { userId: 'user-1', code: STEP_1.code });
  assert.equal(
    previous.acceptedStep,
    1,
    'one step of drift is accepted, which is why the cursor decides',
  );
});

test('refuses a replay against a cursor inside the window and never writes a cursor for a refused code', async () => {
  const { service, store, ctx } = world({ epochMs: STEP_1.epochMs });
  await enroll(service, ctx);

  assert.equal((await service.verify(ctx, { userId: 'user-1', code: STEP_1.code })).acceptedStep, 1);
  await rejects(service.verify(ctx, { userId: 'user-1', code: STEP_1.code }), 'OTP_CODE_REJECTED');
  assert.equal(store.enrollments.get(ID).lastAcceptedStep, 1, 'a refused code leaves the cursor alone');
  await rejects(service.verify(ctx, { userId: 'user-1', code: STEP_0.code }), 'OTP_CODE_REJECTED');

  assert.equal((await service.verify(ctx, { userId: 'user-1', code: STEP_2.code })).acceptedStep, 2);
  await rejects(service.verify(ctx, { userId: 'user-1', code: STEP_2.code }), 'OTP_CODE_REJECTED');
  await rejects(service.verify(ctx, { userId: 'user-1', code: STEP_1.code }), 'OTP_CODE_REJECTED');
  assert.equal(store.seen.advance, 2, 'only accepted codes reach a cursor write');
});

test('refuses a code after the drift window, whether or not a cursor is stored', async () => {
  const outside = world({ epochMs: STEP_2.epochMs });
  await enroll(outside.service, outside.ctx);
  await rejects(
    outside.service.verify(outside.ctx, { userId: 'user-1', code: STEP_0.code }),
    'OTP_CODE_REJECTED',
  );

  const ahead = world({ epochMs: STEP_0.epochMs });
  await enroll(ahead.service, ahead.ctx);
  await rejects(
    ahead.service.verify(ahead.ctx, { userId: 'user-1', code: STEP_2.code }),
    'OTP_CODE_REJECTED',
  );

  const replay = world({ epochMs: STEP_1.epochMs });
  await enroll(replay.service, replay.ctx);
  await replay.service.verify(replay.ctx, { userId: 'user-1', code: STEP_1.code });
  replay.timer.state.epochMs = 150000; // five steps later, the same code is outside the band
  await rejects(
    replay.service.verify(replay.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_CODE_REJECTED',
  );
  assert.equal(replay.store.enrollments.get(ID).lastAcceptedStep, 1);
});

test('a cursor far behind the clock still accepts a current code, a cursor ahead of it does not', async () => {
  const { service, store, ctx } = world({ epochMs: STEP_37037037.epochMs });
  await enroll(service, ctx);
  setRow(store, { lastAcceptedStep: STEP_37037036.step - 500 });

  const accepted = await service.verify(ctx, { userId: 'user-1', code: STEP_37037037.code });
  assert.equal(accepted.acceptedStep, STEP_37037037.step, 'an old enrollment is not locked out');
  assert.equal(store.enrollments.get(ID).lastAcceptedStep, STEP_37037037.step);

  setRow(store, { lastAcceptedStep: STEP_37037037.step + 9 });
  await rejects(service.verify(ctx, { userId: 'user-1', code: STEP_37037036.code }), 'OTP_CLOCK_SKEW');
  assert.equal(store.seen.advance, 1, 'the module refuses instead of writing a cursor it cannot bound');
});

test('two concurrent verifications of one code let exactly one enrollment advance', async () => {
  const { service, store, ctx } = world({ epochMs: STEP_1.epochMs });
  await enroll(service, ctx);
  const attempts = await Promise.allSettled([
    service.verify(ctx, { userId: 'user-1', code: STEP_1.code }),
    service.verify(ctx, { userId: 'user-1', code: STEP_1.code }),
  ]);
  const accepted = attempts.filter((attempt) => attempt.status === 'fulfilled');
  const refused = attempts.filter((attempt) => attempt.status === 'rejected');
  assert.equal(accepted.length, 1);
  assert.equal(refused.length, 1);
  assert.equal(refused[0].reason.code, 'OTP_CODE_REJECTED');
  assert.equal(store.enrollments.get(ID).lastAcceptedStep, STEP_1.step);
});

test('a malformed code, a bad seed, a broken clock and damaged rows each report their own code', async () => {
  const badCode = world({ epochMs: STEP_1.epochMs });
  await enroll(badCode.service, badCode.ctx);
  for (const code of [undefined, null, '', '12345', '1234567', '1234O6', '１２３４５６']) {
    await rejects(badCode.service.verify(badCode.ctx, { userId: 'user-1', code }), 'OTP_CODE_INVALID');
  }

  const unreadable = world({ epochMs: STEP_1.epochMs });
  await enroll(unreadable.service, unreadable.ctx);
  setRow(unreadable.store, { secretEnvelope: 'seal-gone' });
  await rejects(
    unreadable.service.verify(unreadable.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_SEAL_FAILED',
  );

  const shortSeed = world({ epochMs: STEP_1.epochMs });
  await enroll(shortSeed.service, shortSeed.ctx);
  shortSeed.vault.seals.set(shortSeed.store.enrollments.get(ID).secretEnvelope, 'MY');
  await rejects(
    shortSeed.service.verify(shortSeed.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_SEAL_FAILED',
  );

  const plainVault = { protect: async (secret) => secret, reveal: async (value) => value };
  const unsealed = world({ epochMs: STEP_1.epochMs, vault: plainVault });
  await rejects(enroll(unsealed.service, unsealed.ctx), 'OTP_SEAL_FAILED');
  assert.equal(
    unsealed.store.writes.length,
    0,
    'a vault that returns the seed unchanged is refused before any write',
  );

  const fractional = world({ epochMs: STEP_1.epochMs });
  await enroll(fractional.service, fractional.ctx);
  setRow(fractional.store, { lastAcceptedStep: 1.5 });
  await rejects(
    fractional.service.verify(fractional.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_STORE_CORRUPT',
  );

  const wrongUser = world({ epochMs: STEP_1.epochMs });
  await enroll(wrongUser.service, wrongUser.ctx);
  setRow(wrongUser.store, { userId: 'someone-else' });
  await rejects(
    wrongUser.service.verify(wrongUser.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_STORE_CORRUPT',
  );

  const brokenClock = world({ epochMs: STEP_1.epochMs, clock: { nowEpochMs: () => Number.NaN } });
  await enroll(brokenClock.service, brokenClock.ctx);
  await rejects(
    brokenClock.service.verify(brokenClock.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_INVALID_TIME',
  );

  const clockDown = world({
    epochMs: STEP_1.epochMs,
    clock: {
      nowEpochMs: () => {
        throw new Error('clock down');
      },
    },
  });
  await enroll(clockDown.service, clockDown.ctx);
  await rejects(
    clockDown.service.verify(clockDown.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_INVALID_TIME',
  );

  const nothing = world({ epochMs: STEP_1.epochMs });
  await rejects(
    nothing.service.verify(nothing.ctx, { userId: 'user-1', code: STEP_1.code }),
    'OTP_ENROLLMENT_MISSING',
  );

  const weakEntropy = world({ epochMs: STEP_1.epochMs, entropy: () => new Uint8Array(3) });
  await rejects(enroll(weakEntropy.service, weakEntropy.ctx), 'OTP_ENTROPY_FAILED');
});

test('verification reads the injected clock only, never the wall clock', async () => {
  const { service, ctx } = world({ epochMs: STEP_1.epochMs });
  await enroll(service, ctx);
  const original = Date.now;
  Date.now = () => 1; // any wall-clock read would put this verification outside the acceptance band
  try {
    const accepted = await service.verify(ctx, { userId: 'user-1', code: STEP_1.code });
    assert.equal(accepted.acceptedStep, STEP_1.step);
  } finally {
    Date.now = original;
  }
});

test('a recovery code is spent once and a duplicated or corrupted digest store is refused', async () => {
  const { service, store, ctx } = world({ epochMs: STEP_1.epochMs });
  const issued = await enroll(service, ctx);
  assert.equal(issued.recoveryCodes.length, 10);

  const spent = await service.verifyRecoveryCode(ctx, {
    userId: 'user-1',
    code: issued.recoveryCodes[0],
  });
  assert.deepEqual(spent, { userId: 'user-1', usedRecoveryCode: true });
  assert.equal(store.digests.get(ID).length, 9);
  await rejects(
    service.verifyRecoveryCode(ctx, { userId: 'user-1', code: issued.recoveryCodes[0] }),
    'OTP_RECOVERY_INVALID',
  );

  for (const code of [undefined, null, '', 'ABCD-EFGH-IJKL-MNO1', 'ABCD-EFGH-IJKL-MNO']) {
    await rejects(service.verifyRecoveryCode(ctx, { userId: 'user-1', code }), 'OTP_RECOVERY_INVALID');
  }

  const race = world({ epochMs: STEP_1.epochMs });
  const raceCodes = await enroll(race.service, race.ctx);
  const raced = new OtpService({
    issuer: 'Ever Example',
    entropy: hostEntropy(9),
    clock: clock(STEP_1.epochMs),
    vault: race.vault,
    store: { ...race.store, consumeRecoveryDigest: async () => false }, // another replica deleted it first
  });
  await rejects(
    raced.verifyRecoveryCode(race.ctx, { userId: 'user-1', code: raceCodes.recoveryCodes[0] }),
    'OTP_RECOVERY_INVALID',
  );
  assert.equal(race.store.digests.get(ID).length, 10, 'a lost delete leaves the set untouched');

  const duplicated = world({ epochMs: STEP_1.epochMs });
  const duplicatedCodes = await enroll(duplicated.service, duplicated.ctx);
  const list = duplicated.store.digests.get(ID);
  list[1] = list[0]; // the same digest stored twice
  await rejects(
    duplicated.service.verifyRecoveryCode(duplicated.ctx, {
      userId: 'user-1',
      code: duplicatedCodes.recoveryCodes[0],
    }),
    'OTP_STORE_CORRUPT',
  );
  assert.equal(
    duplicated.store.seen.consume,
    0,
    'a corrupted set is refused before any digest is consumed',
  );
  assert.equal(list.length, 10);

  for (const corrupt of [
    ['not-a-digest'],
    [],
    new Array(OTP_MAX_RECOVERY_CODES + 1).fill('a'.repeat(64)),
  ]) {
    const broken = world({ epochMs: STEP_1.epochMs });
    await enroll(broken.service, broken.ctx);
    broken.store.digests.set(ID, [...corrupt]);
    await rejects(
      broken.service.verifyRecoveryCode(broken.ctx, { userId: 'user-1', code: 'ABCD-EFGH-IJKL-MNOP' }),
      'OTP_STORE_CORRUPT',
    );
    assert.equal(broken.store.seen.consume, 0);
  }
});

test('replacing the recovery set invalidates the previous one', async () => {
  const { service, store, ctx } = world({ epochMs: STEP_1.epochMs });
  const first = await enroll(service, ctx);
  const again = await service.resetRecoveryCodes(ctx, { userId: 'user-1', recoveryCodeCount: 8 });
  assert.equal(again.recoveryCodes.length, 8);
  assert.equal(store.digests.get(ID).length, 8);
  assert.equal(
    again.recoveryCodes.some((code) => first.recoveryCodes.includes(code)),
    false,
  );

  await rejects(
    service.verifyRecoveryCode(ctx, { userId: 'user-1', code: first.recoveryCodes[0] }),
    'OTP_RECOVERY_INVALID',
  );
  const spent = await service.verifyRecoveryCode(ctx, {
    userId: 'user-1',
    code: again.recoveryCodes[0],
  });
  assert.equal(spent.usedRecoveryCode, true);

  await rejects(service.resetRecoveryCodes(ctx, { userId: 'nobody' }), 'OTP_ENROLLMENT_MISSING');
  await rejects(
    service.resetRecoveryCodes(ctx, { userId: 'user-1', recoveryCodeCount: 0 }),
    'OTP_INVALID_COUNT',
  );
});

test('one enrollment per user per tenant, and removal takes the digest set with it', async () => {
  const { service, store, ctx } = world({ epochMs: STEP_1.epochMs });
  const tenantTwo = context({ tenantId: 'tenant-2' });
  await enroll(service, ctx);
  await enroll(service, tenantTwo);
  assert.equal(store.enrollments.size, 2, 'the same user id in two tenants is two rows');
  await rejects(
    service.enroll(ctx, { userId: 'user-1', accountName: 'other@example.test' }),
    'OTP_ENROLLMENT_EXISTS',
  );
  assert.deepEqual(await service.enrollmentStatus(ctx, 'user-1'), {
    userId: 'user-1',
    enrolled: true,
    recoveryCodesRemaining: 10,
  });
  assert.equal(store.digests.get('tenant-2|user-1').length, 10);
  assert.deepEqual(await service.enrollmentStatus(context({ tenantId: 'tenant-3' }), 'user-1'), {
    userId: 'user-1',
    enrolled: false,
    recoveryCodesRemaining: 0,
  });

  const accepted = await service.verify(tenantTwo, { userId: 'user-1', code: STEP_1.code });
  assert.equal(accepted.acceptedStep, STEP_1.step);
  assert.equal(
    store.enrollments.get(ID).lastAcceptedStep,
    null,
    'one tenant cursor never moves another',
  );

  const removed = await service.removeEnrollment(ctx, 'user-1');
  assert.deepEqual(removed, { userId: 'user-1', removed: true });
  assert.equal(store.enrollments.size, 1);
  assert.equal(
    store.digests.has(ID),
    false,
    'the declared cascade is what keeps digests from outliving an enrollment',
  );
  assert.deepEqual(await service.enrollmentStatus(ctx, 'user-1'), {
    userId: 'user-1',
    enrolled: false,
    recoveryCodesRemaining: 0,
  });
  assert.deepEqual(await service.removeEnrollment(ctx, 'user-1'), { userId: 'user-1', removed: false });
});

test('the module stores no secret, code or enrollment URI and logs nothing', async () => {
  const { service, store, vault, ctx } = world({ epochMs: STEP_1.epochMs });
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'];
  const original = new Map(methods.map((name) => [name, console[name]]));
  const logged = [];
  for (const name of methods) console[name] = (...args) => logged.push(args.map(String).join(' '));
  let issued;
  try {
    issued = await enroll(service, ctx);
    await service.verify(ctx, { userId: 'user-1', code: STEP_1.code });
    await service.verifyRecoveryCode(ctx, { userId: 'user-1', code: issued.recoveryCodes[3] });
    await service.resetRecoveryCodes(ctx, { userId: 'user-1' });
    await service.enrollmentStatus(ctx, 'user-1');
    await rejects(service.verify(ctx, { userId: 'user-1', code: '000000' }), 'OTP_CODE_REJECTED');
    await rejects(service.verify(ctx, { userId: 'user-1', code: 'abc' }), 'OTP_CODE_INVALID');
    await rejects(
      service.verifyRecoveryCode(ctx, { userId: 'user-1', code: 'ABCD-EFGH-IJKL-MNO1' }),
      'OTP_RECOVERY_INVALID',
    );
  } finally {
    for (const [name, value] of original) console[name] = value;
  }

  const secret = [...vault.seals.values()][0];
  assert.ok(
    typeof secret === 'string' && secret.length > 1,
    'the vault holds the seed, the module never does',
  );
  assert.equal(logged.length, 0, 'the module logs nothing on any path, success or failure');

  const written = store.writes.filter((value) => typeof value === 'string');
  const digests = written.filter((value) => /^[a-f0-9]{64}$/.test(value));
  const envelopes = written.filter((value) => !/^[a-f0-9]{64}$/.test(value));
  assert.equal(digests.length, 20, 'both recovery sets were stored as digests only');
  assert.deepEqual(envelopes, ['seal-1'], 'the enrollment row holds only the vault handle');
  for (const code of issued.recoveryCodes) assert.equal(written.includes(code), false);
  for (const typed of [STEP_0.code, STEP_1.code, STEP_2.code])
    assert.equal(written.includes(typed), false);
  for (const secretish of [secret, issued.otpauthUrl]) {
    assert.equal(JSON.stringify(store.writes).includes(secretish), false);
  }
  for (const line of logged) {
    for (const secretish of [secret, issued.otpauthUrl, ...issued.recoveryCodes]) {
      assert.equal(line.includes(secretish), false);
    }
  }
});

test('a miswired host fails at startup, not at the first verification', async () => {
  const good = {
    issuer: 'Ever Example',
    entropy: hostEntropy(),
    clock: clock(0),
    vault: createVault(),
    store: createStore(),
  };
  for (const field of ['issuer', 'entropy', 'clock', 'vault', 'store']) {
    assert.throws(() => OtpModule.forRoot({ ...good, [field]: undefined }), TypeError, field);
    assert.throws(() => new OtpService({ ...good, [field]: undefined }), TypeError, field);
  }
  assert.throws(() => OtpModule.forRoot({ ...good, issuer: '  ' }), TypeError);
  assert.throws(() => OtpModule.forRoot({ ...good, issuer: 'bad\nissuer' }), TypeError);
  assert.throws(() => OtpModule.forRoot({ ...good, recoveryCodes: 0 }), TypeError);
  assert.throws(
    () => OtpModule.forRoot({ ...good, recoveryCodes: OTP_MAX_RECOVERY_CODES + 1 }),
    TypeError,
  );
  assert.throws(
    () => OtpModule.forRoot({ ...good, store: { ...good.store, advance: undefined } }),
    TypeError,
  );

  const registration = OtpModule.forRoot(good);
  assert.equal(registration.module, OtpModule);
  const provider = registration.providers[0];
  assert.ok(Object.isFrozen(provider.useValue));
  assert.equal(provider.useValue.issuer, 'Ever Example');
  assert.equal(provider.useValue.recoveryCodes, 10, 'the primitive default batch size');

  const goodAsync = OtpModule.forRootAsync({
    imports: [],
    inject: [],
    useFactory: async () => ({ ...good, recoveryCodes: 4 }),
  });
  assert.deepEqual(await goodAsync.providers[0].useFactory(), {
    ...provider.useValue,
    recoveryCodes: 4,
  });
  const badAsync = OtpModule.forRootAsync({
    imports: [],
    inject: [],
    useFactory: async () => ({ ...good, entropy: 'nope' }),
  });
  await assert.rejects(badAsync.providers[0].useFactory(), TypeError);
});

test('scope comes from the authenticated context and a typed user id is validated', async () => {
  const { service } = world({ epochMs: STEP_1.epochMs });
  await enroll(service, context());
  for (const userId of ['', '   ', 'user\t1', 'user1 ', 'x'.repeat(129)]) {
    await rejects(service.verify(context(), { userId, code: STEP_1.code }), 'OTP_SCOPE_REQUIRED');
  }
  await rejects(
    service.verify({ ...context(), tenantId: '' }, { userId: 'user-1', code: STEP_1.code }),
    'OTP_SCOPE_REQUIRED',
  );
  await rejects(
    service.verify({ tenantId: 'tenant-1' }, { userId: 'user-1', code: STEP_1.code }),
    'OTP_SCOPE_REQUIRED',
  );
});

test('the declared tables, the manifest and the published error rules agree', () => {
  const [enrollment, recovery] = otpEntityMappings;
  assert.equal(enrollment.table, OTP_ENROLLMENT_TABLE);
  assert.equal(recovery.table, OTP_RECOVERY_TABLE);
  assert.deepEqual(otpManifest.entities, [OTP_ENROLLMENT_TABLE, OTP_RECOVERY_TABLE]);
  assert.deepEqual(otpManifest.permissions, ['otp.enroll', 'otp.verify', 'otp.recovery', 'otp.reset']);
  assert.deepEqual(otpManifest.features, ['otp.authenticator']);
  assert.deepEqual(enrollment.scope, { level: 'tenant', tenant: 'tenantId' });
  assert.deepEqual(enrollment.primary, ['tenantId', 'userId']);
  assert.deepEqual(recovery.primary, ['tenantId', 'userId', 'digest']);
  assert.deepEqual(recovery.references, [
    {
      name: 'otp_recovery_code_enrollment',
      columns: ['tenantId', 'userId'],
      target: OTP_ENROLLMENT_TABLE,
      targetColumns: ['tenantId', 'userId'],
      onDelete: 'CASCADE',
      onUpdate: 'NO ACTION',
    },
  ]);
  assert.deepEqual(
    enrollment.columns.find((column) => column.name === 'lastAcceptedStep'),
    {
      name: 'lastAcceptedStep',
      type: 'integer',
      nullable: true,
    },
  );
  assert.deepEqual(
    enrollment.columns.find((column) => column.name === 'secretEnvelope'),
    {
      name: 'secretEnvelope',
      type: 'text',
      nullable: false,
    },
  );
  assert.deepEqual(
    recovery.columns.find((column) => column.name === 'digest'),
    {
      name: 'digest',
      type: 'varchar',
      nullable: false,
      length: 64,
    },
  );
  assert.ok(Object.isFrozen(otpEntityMappings));

  const codes = new Set(otpPublicErrorRules.map((rule) => rule.code));
  assert.equal(codes.size, otpPublicErrorRules.length, 'one rule per code');
  for (const rule of otpPublicErrorRules) {
    assert.ok(rule.status >= 400 && rule.status < 600, rule.code);
    assert.equal(/[${}]/.test(rule.message), false, 'rule text is static');
    assert.ok(/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(rule.code), rule.code);
  }
  for (const code of [
    'OTP_SCOPE_REQUIRED',
    'OTP_CODE_INVALID',
    'OTP_CODE_REJECTED',
    'OTP_RECOVERY_INVALID',
    'OTP_ENROLLMENT_MISSING',
    'OTP_ENROLLMENT_EXISTS',
    'OTP_STORE_CORRUPT',
    'OTP_SEAL_FAILED',
    'OTP_CLOCK_SKEW',
    'OTP_INVALID_TIME',
    'OTP_ENTROPY_FAILED',
    'OTP_INVALID_COUNT',
    'OTP_DIGEST_FAILED',
  ]) {
    assert.ok(codes.has(code), 'module code ' + code + ' must be published');
  }
});
