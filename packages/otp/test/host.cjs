// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

'use strict';

require('reflect-metadata');
const assert = require('node:assert/strict');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const { OtpModule, OtpService, otpManifest } = require('../dist/index.cjs');
const { createExecutionContext } = require('@ever-co/nestjs-context');

const context = createExecutionContext({
  tenantId: 'tenant-1',
  actor: { id: 'actor-1', kind: 'user' },
  permissions: ['otp.verify'],
  locale: 'en',
  correlationId: 'corr-1',
});

// The RFC 6238 key for the seed, distinct bytes per recovery code.
const key = new TextEncoder().encode('12345678901234567890');
let value = 1;
const entropy = (size) =>
  size === key.length
    ? Uint8Array.from(key)
    : Uint8Array.from({ length: size }, () => (value = (value * 31 + 17) % 251));

const vault = () => {
  const seals = new Map();
  let issued = 0;
  return {
    protect: async (secret) => {
      issued += 1;
      seals.set('seal-' + issued, secret);
      return 'seal-' + issued;
    },
    reveal: async (envelope) => {
      if (!seals.has(envelope)) throw new Error('unknown seal');
      return seals.get(envelope);
    },
  };
};

const store = () => {
  const rows = new Map();
  return {
    insert: async (ctx, { userId, secretEnvelope, recoveryDigests }) => {
      const id = ctx.tenantId + '|' + userId;
      if (rows.has(id)) return false;
      rows.set(id, { userId, secretEnvelope, lastAcceptedStep: null, digests: [...recoveryDigests] });
      return true;
    },
    load: async (ctx, userId) => {
      const row = rows.get(ctx.tenantId + '|' + userId);
      return row === undefined
        ? null
        : {
            userId: row.userId,
            secretEnvelope: row.secretEnvelope,
            lastAcceptedStep: row.lastAcceptedStep,
          };
    },
    advance: async (ctx, { userId, expectedStep, acceptedStep }) => {
      const id = ctx.tenantId + '|' + userId;
      const row = rows.get(id);
      if (row === undefined || row.lastAcceptedStep !== expectedStep) return false;
      rows.set(id, { ...row, lastAcceptedStep: acceptedStep });
      return true;
    },
    remove: async (ctx, userId) => rows.delete(ctx.tenantId + '|' + userId),
    loadRecoveryDigests: async (ctx, userId) => [
      ...(rows.get(ctx.tenantId + '|' + userId)?.digests ?? []),
    ],
    replaceRecoveryDigests: async (ctx, { userId, digests }) => {
      const id = ctx.tenantId + '|' + userId;
      const row = rows.get(id);
      if (row === undefined) return false;
      rows.set(id, { ...row, digests: [...digests] });
      return true;
    },
    consumeRecoveryDigest: async (ctx, { userId, digest }) => {
      const id = ctx.tenantId + '|' + userId;
      const row = rows.get(id);
      if (row === undefined) return false;
      const at = row.digests.indexOf(digest);
      if (at < 0) return false;
      row.digests.splice(at, 1);
      return true;
    },
  };
};

function options(epochMs) {
  return {
    issuer: 'Ever Example',
    entropy,
    clock: { nowEpochMs: () => epochMs },
    vault: vault(),
    store: store(),
  };
}

async function use(registration, expectedCursor) {
  class Host {}
  Module({ imports: [registration] })(Host);
  const app = await NestFactory.createApplicationContext(Host, { logger: false, abortOnError: false });
  try {
    const service = app.get(OtpService);
    assert.ok(service instanceof OtpService, 'OtpService is injectable from the module');
    const issued = await service.enroll(context, { userId: 'user-1', accountName: 'user@example.test' });
    assert.equal(
      issued.otpauthUrl,
      'otpauth://totp/Ever%20Example:user%40example.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' +
        '&issuer=Ever%20Example&algorithm=SHA1&digits=6&period=30',
    );
    assert.equal(issued.recoveryCodes.length, 10);
    assert.equal(
      (await service.verify(context, { userId: 'user-1', code: '287082' })).acceptedStep,
      expectedCursor,
    );
    await assert.rejects(service.verify(context, { userId: 'user-1', code: '287082' }), (error) => {
      assert.equal(error.name, 'DomainError');
      assert.equal(error.code, 'OTP_CODE_REJECTED');
      return true;
    });
    const spent = await service.verifyRecoveryCode(context, {
      userId: 'user-1',
      code: issued.recoveryCodes[2],
    });
    assert.equal(spent.usedRecoveryCode, true);
    assert.deepEqual(await service.enrollmentStatus(context, 'user-1'), {
      userId: 'user-1',
      enrolled: true,
      recoveryCodesRemaining: 9,
    });
  } finally {
    await app.close();
  }
}

async function main() {
  const SETTINGS = Symbol('otp.host.options');

  class SettingsModule {}
  Module({ providers: [{ provide: SETTINGS, useValue: options(59000) }], exports: [SETTINGS] })(
    SettingsModule,
  );
  class AsyncHost {}
  Module({
    imports: [
      SettingsModule,
      OtpModule.forRootAsync({
        imports: [SettingsModule],
        inject: [SETTINGS],
        useFactory: async (supplied) => supplied,
      }),
    ],
  })(AsyncHost);
  const asyncApp = await NestFactory.createApplicationContext(AsyncHost, {
    logger: false,
    abortOnError: false,
  });
  try {
    const service = asyncApp.get(OtpService);
    await service.enroll(context, { userId: 'user-1', accountName: 'user@example.test' });
    assert.equal((await service.verify(context, { userId: 'user-1', code: '287082' })).acceptedStep, 1);
  } finally {
    await asyncApp.close();
  }

  await use(OtpModule.forRoot(options(59000)), 1);
  assert.ok(otpManifest.entities.length === 2, 'the host registry sees the two owned tables');
  console.log(
    'One synchronous and one asynchronous host enrolled, verified, refused a replay and spent a recovery code',
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
