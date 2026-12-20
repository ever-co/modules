// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import {
  Inject,
  Injectable,
  Module,
  type DynamicModule,
  type FactoryProvider,
  type ModuleMetadata,
} from '@nestjs/common';
import { DomainError } from '@ever-co/errors';
import { createExecutionContext, type ExecutionContext } from '@ever-co/nestjs-context';
import { defineModuleManifest, type ModuleManifest } from '@ever-co/nestjs-module';
import { defineEntityCatalog, type EntityMapping } from '@ever-co/nestjs-orm';
import {
  buildOtpauthUrl,
  decodeBase32,
  findRecoveryCodeHash,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchingTimeStep,
  normalizeRecoveryCode,
  normalizeTotpCode,
  timeStepAt,
  RECOVERY_CODE_COUNT,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
  type EntropySource,
} from '@ever-co/otp';

/** A batch and a stored digest list are both capped at 100 by the primitive. */
export const OTP_MAX_RECOVERY_CODES = 100;
/** Physical table names this module owns. Nothing else writes them. */
export const OTP_ENROLLMENT_TABLE = 'otp_enrollment';
export const OTP_RECOVERY_TABLE = 'otp_recovery_code';

const MIN_SEED_BYTES = 16;
const MAX_SEED_BYTES = 64;
const MAX_ID_LENGTH = 128;
const MAX_LABEL_LENGTH = 256;
const DRIFT_STEPS = 1;

const OPTIONS = Symbol.for('@ever-co/otp-nestjs/options');

function refuse(code: string, message: string): never {
  throw new DomainError(code, message);
}

function identifier(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > MAX_ID_LENGTH ||
    value.trim() !== value ||
    /\p{Cc}/u.test(value)
  ) {
    refuse('OTP_SCOPE_REQUIRED', 'The authenticator operation needs an authenticated tenant and user.');
  }
  return value;
}

function scoped(context: ExecutionContext): ExecutionContext {
  try {
    return createExecutionContext(context);
  } catch {
    // A context the host could not authenticate is never a scope for an enrollment.
    refuse('OTP_SCOPE_REQUIRED', 'The authenticator operation needs an authenticated tenant and user.');
  }
}

function digestList(values: readonly string[]): readonly string[] {
  if (!Array.isArray(values) || !values.length || values.length > OTP_MAX_RECOVERY_CODES) {
    refuse('OTP_STORE_CORRUPT', 'The recovery code record is unreadable.');
  }
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value) || seen.has(value)) {
      refuse('OTP_STORE_CORRUPT', 'The recovery code record is unreadable.');
    }
    seen.add(value);
  }
  return Object.freeze([...values]);
}

/** Fresh enrollment state the host must persist before it can display anything. */
export interface OtpEnrollInput {
  readonly userId: string;
  /** The account label shown in the authenticator app. Supplied by the host. */
  readonly accountName: string;
  readonly recoveryCodeCount?: number;
}

/** Treat the returned URI and codes as display-once secrets. */
export interface OtpEnrollmentIssued {
  readonly userId: string;
  readonly otpauthUrl: string;
  readonly recoveryCodes: readonly string[];
  readonly digits: number;
  readonly periodSeconds: number;
}

export interface OtpCodeInput {
  readonly userId: string;
  readonly code: string | null | undefined;
}

/** A time-based code advanced the enrollment cursor. */
export interface OtpStepVerified {
  readonly userId: string;
  readonly acceptedStep: number;
}

/** A recovery code was consumed. The host decides what a recovery login may grant. */
export interface OtpRecoveryVerified {
  readonly userId: string;
  readonly usedRecoveryCode: true;
}

export interface OtpRecoveryCodesIssued {
  readonly userId: string;
  readonly recoveryCodes: readonly string[];
}

/** Enrollment state safe to show a signed-in user. It carries no seed and no URI. */
export interface OtpEnrollmentStatus {
  readonly userId: string;
  readonly enrolled: boolean;
  readonly recoveryCodesRemaining: number;
}

export interface OtpEnrollmentRemoved {
  readonly userId: string;
  readonly removed: boolean;
}

/** One enrollment row in the shape this module wrote. */
export interface OtpEnrollmentRecord {
  readonly userId: string;
  readonly secretEnvelope: string;
  readonly lastAcceptedStep: number | null;
}

/** The host supplies the clock. No function in this module reads the wall clock. */
export interface OtpClock {
  readonly nowEpochMs: () => number;
}

/** The host protects the seed at rest. This module stores only what protect returns. */
export interface OtpSecretVault {
  readonly protect: (secret: string) => Promise<string>;
  readonly reveal: (envelope: string) => Promise<string>;
}

/**
 * The host implements every method against this module's two tables, scoped to the
 * validated context. `insert` and `replaceRecoveryDigests` each write both tables in one
 * transaction. `advance` and `consumeRecoveryDigest` are the single conditional writes
 * that make a code single use; a plain read-then-write cannot prevent concurrent reuse.
 */
export interface OtpStore {
  /** Insert the enrollment and its digest set together. Return false when the user is enrolled. */
  readonly insert: (
    context: ExecutionContext,
    input: {
      readonly userId: string;
      readonly secretEnvelope: string;
      readonly recoveryDigests: readonly string[];
    },
  ) => Promise<boolean>;
  /** Read one enrollment by tenant and user, or null when nothing is enrolled. */
  readonly load: (context: ExecutionContext, userId: string) => Promise<OtpEnrollmentRecord | null>;
  /**
   * Write the new cursor with one statement, for example
   * `UPDATE otp_enrollment SET last_accepted_step = $accepted
   *    WHERE tenant_id = $tenant AND user_id = $user
   *      AND last_accepted_step IS NOT DISTINCT FROM $expected
   *      AND ($expected IS NULL OR $accepted > last_accepted_step)`.
   * Return true only when exactly that write landed.
   */
  readonly advance: (
    context: ExecutionContext,
    input: {
      readonly userId: string;
      readonly expectedStep: number | null;
      readonly acceptedStep: number;
    },
  ) => Promise<boolean>;
  /** Remove the enrollment and, through the declared cascade, its digest set. */
  readonly remove: (context: ExecutionContext, userId: string) => Promise<boolean>;
  /** Read only this user's digests. Never return a digest from another enrollment. */
  readonly loadRecoveryDigests: (
    context: ExecutionContext,
    userId: string,
  ) => Promise<readonly string[]>;
  /** Delete the previous digest set and insert this one in the same transaction. */
  readonly replaceRecoveryDigests: (
    context: ExecutionContext,
    input: { readonly userId: string; readonly digests: readonly string[] },
  ) => Promise<boolean>;
  /** Delete one digest by its key. Return true only when that row was still there. */
  readonly consumeRecoveryDigest: (
    context: ExecutionContext,
    input: { readonly userId: string; readonly digest: string },
  ) => Promise<boolean>;
}

export interface OtpOptions {
  /** The issuer label the host wants in every authenticator app. Never a default. */
  readonly issuer: string;
  /** Cryptographic byte source. This module never supplies one of its own. */
  readonly entropy: EntropySource;
  readonly clock: OtpClock;
  readonly vault: OtpSecretVault;
  readonly store: OtpStore;
  /** Recovery codes issued per enrollment. Defaults to the primitive's ten. */
  readonly recoveryCodes?: number;
}

export interface AsyncOtpOptions
  extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<OtpOptions>, 'useFactory' | 'inject'> {}

function label(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > MAX_LABEL_LENGTH ||
    value.trim() !== value ||
    /[\p{Cc}\p{Cf}]/u.test(value)
  ) {
    throw new TypeError('Expected a ' + field + ' label');
  }
  return value;
}

/** Reject a miswired host at startup instead of at the first verification. */
export function prepareOtpOptions(input: OtpOptions): OtpOptions {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Expected authenticator options');
  }
  const { issuer, entropy, clock, vault, store } = input;
  label(issuer, 'issuer');
  if (typeof entropy !== 'function') throw new TypeError('Expected an injected entropy source');
  if (clock === null || typeof clock !== 'object' || typeof clock.nowEpochMs !== 'function') {
    throw new TypeError('Expected an injected clock');
  }
  if (
    vault === null ||
    typeof vault !== 'object' ||
    typeof vault.protect !== 'function' ||
    typeof vault.reveal !== 'function'
  ) {
    throw new TypeError('Expected an injected secret vault');
  }
  if (
    store === null ||
    typeof store !== 'object' ||
    typeof store.insert !== 'function' ||
    typeof store.load !== 'function' ||
    typeof store.advance !== 'function' ||
    typeof store.remove !== 'function' ||
    typeof store.loadRecoveryDigests !== 'function' ||
    typeof store.replaceRecoveryDigests !== 'function' ||
    typeof store.consumeRecoveryDigest !== 'function'
  ) {
    throw new TypeError('Expected an injected enrollment store');
  }
  const recoveryCodes = input.recoveryCodes ?? RECOVERY_CODE_COUNT;
  if (
    !Number.isSafeInteger(recoveryCodes) ||
    recoveryCodes < 1 ||
    recoveryCodes > OTP_MAX_RECOVERY_CODES
  ) {
    throw new TypeError('Expected a recovery code count from 1 to 100');
  }
  return Object.freeze({
    issuer,
    entropy,
    clock: Object.freeze({ nowEpochMs: clock.nowEpochMs }),
    vault: Object.freeze({ protect: vault.protect, reveal: vault.reveal }),
    store: Object.freeze({
      insert: store.insert,
      load: store.load,
      advance: store.advance,
      remove: store.remove,
      loadRecoveryDigests: store.loadRecoveryDigests,
      replaceRecoveryDigests: store.replaceRecoveryDigests,
      consumeRecoveryDigest: store.consumeRecoveryDigest,
    }),
    recoveryCodes,
  });
}

/** Storage declarations for the two tables this module owns. No driver is imported. */
export const otpEntityMappings: readonly EntityMapping[] = defineEntityCatalog([
  {
    table: OTP_ENROLLMENT_TABLE,
    scope: { level: 'tenant', tenant: 'tenantId' },
    columns: [
      { name: 'tenantId', type: 'varchar', nullable: false },
      { name: 'userId', type: 'varchar', nullable: false },
      { name: 'secretEnvelope', type: 'text', nullable: false },
      { name: 'lastAcceptedStep', type: 'integer', nullable: true },
      { name: 'enrolledAt', type: 'timestamp', nullable: false, default: 'now' },
    ],
    primary: ['tenantId', 'userId'],
    indexes: [],
    references: [],
  },
  {
    table: OTP_RECOVERY_TABLE,
    scope: { level: 'tenant', tenant: 'tenantId' },
    columns: [
      { name: 'tenantId', type: 'varchar', nullable: false },
      { name: 'userId', type: 'varchar', nullable: false },
      { name: 'digest', type: 'varchar', length: 64, nullable: false },
    ],
    primary: ['tenantId', 'userId', 'digest'],
    indexes: [],
    references: [
      {
        name: 'otp_recovery_code_enrollment',
        columns: ['tenantId', 'userId'],
        target: OTP_ENROLLMENT_TABLE,
        targetColumns: ['tenantId', 'userId'],
        onDelete: 'CASCADE',
        onUpdate: 'NO ACTION',
      },
    ],
  },
]);

export const otpManifest: ModuleManifest = defineModuleManifest({
  namespace: 'otp',
  permissions: ['otp.enroll', 'otp.verify', 'otp.recovery', 'otp.reset'],
  features: ['otp.authenticator'],
  requires: [],
  entities: [OTP_ENROLLMENT_TABLE, OTP_RECOVERY_TABLE],
  migrations: [],
  schema: '',
});

/** Static text for `@ever-co/nestjs-http` error rules. No code, seed or value is ever interpolated. */
export interface OtpPublicErrorRule {
  readonly code: string;
  readonly status: number;
  readonly message: string;
}

/** Pass every entry to `HttpErrorFilter` options `rules`. Covers module codes and primitive codes. */
export const otpPublicErrorRules: readonly OtpPublicErrorRule[] = Object.freeze([
  {
    code: 'OTP_SCOPE_REQUIRED',
    status: 403,
    message: 'The authenticator operation needs an authenticated tenant and user.',
  },
  { code: 'OTP_CODE_INVALID', status: 401, message: 'The authenticator code is not valid.' },
  { code: 'OTP_CODE_REJECTED', status: 401, message: 'The authenticator code was not accepted.' },
  { code: 'OTP_RECOVERY_INVALID', status: 401, message: 'The recovery code was not accepted.' },
  {
    code: 'OTP_ENROLLMENT_MISSING',
    status: 404,
    message: 'No authenticator is enrolled for this user.',
  },
  {
    code: 'OTP_ENROLLMENT_EXISTS',
    status: 409,
    message: 'An authenticator is already enrolled for this user.',
  },
  { code: 'OTP_STORE_CORRUPT', status: 500, message: 'The authenticator record is unreadable.' },
  { code: 'OTP_SEAL_FAILED', status: 500, message: 'The authenticator seed is unreadable.' },
  {
    code: 'OTP_CLOCK_SKEW',
    status: 500,
    message: 'The server clock does not match the authenticator record.',
  },
  { code: 'OTP_INVALID_BASE32', status: 422, message: 'Invalid Base32 encoding.' },
  { code: 'OTP_INVALID_BYTES', status: 422, message: 'Expected unsigned bytes.' },
  { code: 'OTP_INVALID_SEED', status: 422, message: 'Invalid authenticator seed length.' },
  { code: 'OTP_INVALID_LABEL', status: 422, message: 'Expected an issuer and account label.' },
  { code: 'OTP_INVALID_COUNT', status: 422, message: 'Invalid recovery code count.' },
  { code: 'OTP_INVALID_TIME', status: 500, message: 'Expected a nonnegative millisecond timestamp.' },
  { code: 'OTP_ENTROPY_FAILED', status: 503, message: 'Fresh random bytes are required.' },
  { code: 'OTP_DIGEST_FAILED', status: 500, message: 'Recovery digest unavailable.' },
]);

/** Injectable authenticator enrollment, verification and recovery for one Nest application. */
export class OtpService {
  private readonly options: OtpOptions;

  constructor(options: OtpOptions) {
    this.options = prepareOtpOptions(options);
  }

  /**
   * Creates the seed, the digest set and one enrollment row, then returns the enrollment URI
   * and the recovery codes. Both are shown once and are never returned by any other method.
   *
   * @param context The authenticated request or job.
   * @param input The user, the account label and an optional batch size.
   * @returns The display-once enrollment URI and the plaintext recovery codes.
   */
  async enroll(context: ExecutionContext, input: OtpEnrollInput): Promise<OtpEnrollmentIssued> {
    const scope = scoped(context);
    const userId = identifier(input?.userId);
    const count = input?.recoveryCodeCount ?? this.options.recoveryCodes;
    const secret = generateTotpSecret(this.options.entropy);
    // The label is checked before anything is written, so a bad label cannot leave a half-made enrollment.
    const otpauthUrl = buildOtpauthUrl({
      issuer: this.options.issuer,
      accountName: input?.accountName,
      secret,
    });
    const envelope = await this.seal(secret);
    const recoveryCodes = generateRecoveryCodes(this.options.entropy, count);
    const digests = Object.freeze(
      await Promise.all(recoveryCodes.map((code) => hashRecoveryCode(code))),
    );
    const inserted = await this.options.store.insert(scope, {
      userId,
      secretEnvelope: envelope,
      recoveryDigests: digests,
    });
    if (!inserted)
      refuse('OTP_ENROLLMENT_EXISTS', 'An authenticator is already enrolled for this user.');
    return Object.freeze({
      userId,
      otpauthUrl,
      recoveryCodes: Object.freeze(recoveryCodes),
      digits: TOTP_DIGITS,
      periodSeconds: TOTP_PERIOD_SECONDS,
    });
  }

  /**
   * Verifies a time-based code and moves the enrollment cursor with one conditional write.
   * A code that matched an earlier step, a code outside the acceptance band and a code whose
   * write lost a race are all reported as the same rejection on purpose.
   *
   * @param context The authenticated request or job.
   * @param input The user and the typed code.
   * @returns The step that was consumed.
   */
  async verify(context: ExecutionContext, input: OtpCodeInput): Promise<OtpStepVerified> {
    const scope = scoped(context);
    const userId = identifier(input?.userId);
    if (normalizeTotpCode(input?.code) === '') {
      refuse('OTP_CODE_INVALID', 'The authenticator code is not valid.');
    }
    const epochMs = this.epoch();
    const current = timeStepAt(epochMs);
    const stored = await this.read(scope, userId);
    const cursor = stored.lastAcceptedStep;
    if (cursor !== null && cursor > current + DRIFT_STEPS) {
      refuse('OTP_CLOCK_SKEW', 'The server clock does not match the authenticator record.');
    }
    const secret = await this.unseal(stored.secretEnvelope);
    const matched = await matchingTimeStep(secret, input?.code, epochMs, cursor);
    if (matched === null) refuse('OTP_CODE_REJECTED', 'The authenticator code was not accepted.');
    const advanced = await this.options.store.advance(scope, {
      userId,
      expectedStep: cursor,
      acceptedStep: matched,
    });
    if (!advanced) refuse('OTP_CODE_REJECTED', 'The authenticator code was not accepted.');
    return Object.freeze({ userId, acceptedStep: matched });
  }

  /**
   * Consumes one recovery code with a single conditional delete and replaces its digest set
   * so it can never be presented again. A store holding the same digest twice, a digest that
   * is not a lowercase SHA-256 hex value or an empty set is refused before any comparison.
   *
   * @param context The authenticated request or job.
   * @param input The user and the typed recovery code.
   * @returns The user whose recovery code was spent.
   */
  async verifyRecoveryCode(
    context: ExecutionContext,
    input: OtpCodeInput,
  ): Promise<OtpRecoveryVerified> {
    const scope = scoped(context);
    const userId = identifier(input?.userId);
    if (normalizeRecoveryCode(input?.code) === '') {
      refuse('OTP_RECOVERY_INVALID', 'The recovery code was not accepted.');
    }
    await this.read(scope, userId);
    const digests = digestList(await this.options.store.loadRecoveryDigests(scope, userId));
    const digest = await findRecoveryCodeHash(digests, input?.code);
    if (digest === null) refuse('OTP_RECOVERY_INVALID', 'The recovery code was not accepted.');
    const consumed = await this.options.store.consumeRecoveryDigest(scope, { userId, digest });
    if (!consumed) refuse('OTP_RECOVERY_INVALID', 'The recovery code was not accepted.');
    return Object.freeze({ userId, usedRecoveryCode: true });
  }

  /**
   * Issues a new recovery code set and invalidates the previous one in the same transaction.
   *
   * @param context The authenticated request or job.
   * @param input The user and an optional batch size.
   * @returns The new plaintext recovery codes, shown once.
   */
  async resetRecoveryCodes(
    context: ExecutionContext,
    input: { readonly userId: string; readonly recoveryCodeCount?: number },
  ): Promise<OtpRecoveryCodesIssued> {
    const scope = scoped(context);
    const userId = identifier(input?.userId);
    await this.read(scope, userId);
    const recoveryCodes = generateRecoveryCodes(
      this.options.entropy,
      input?.recoveryCodeCount ?? this.options.recoveryCodes,
    );
    const digests = Object.freeze(
      await Promise.all(recoveryCodes.map((code) => hashRecoveryCode(code))),
    );
    const replaced = await this.options.store.replaceRecoveryDigests(scope, { userId, digests });
    if (!replaced) refuse('OTP_ENROLLMENT_MISSING', 'No authenticator is enrolled for this user.');
    return Object.freeze({ userId, recoveryCodes: Object.freeze(recoveryCodes) });
  }

  /**
   * Enrollment state for a signed-in user. Reads no seed and never calls the vault.
   *
   * @param context The authenticated request or job.
   * @param userId The user being described.
   * @returns Whether an enrollment exists and how many recovery codes remain.
   */
  async enrollmentStatus(context: ExecutionContext, userIdInput: string): Promise<OtpEnrollmentStatus> {
    const scope = scoped(context);
    const userId = identifier(userIdInput);
    const stored = await this.options.store.load(scope, userId);
    if (stored === null) return Object.freeze({ userId, enrolled: false, recoveryCodesRemaining: 0 });
    this.checkRecord(stored, userId);
    const digests = digestList(await this.options.store.loadRecoveryDigests(scope, userId));
    return Object.freeze({ userId, enrolled: true, recoveryCodesRemaining: digests.length });
  }

  /**
   * Removes the enrollment and its whole digest set.
   *
   * @param context The authenticated request or job.
   * @param userId The user whose enrollment is withdrawn.
   * @returns Whether a row was removed.
   */
  async removeEnrollment(context: ExecutionContext, userIdInput: string): Promise<OtpEnrollmentRemoved> {
    const scope = scoped(context);
    const userId = identifier(userIdInput);
    const removed = await this.options.store.remove(scope, userId);
    return Object.freeze({ userId, removed });
  }

  private epoch(): number {
    let epochMs: unknown;
    try {
      epochMs = this.options.clock.nowEpochMs();
    } catch {
      // The host clock error might carry private state.
      refuse('OTP_INVALID_TIME', 'Expected a nonnegative millisecond timestamp.');
    }
    if (typeof epochMs !== 'number' || !Number.isSafeInteger(epochMs) || epochMs < 0) {
      refuse('OTP_INVALID_TIME', 'Expected a nonnegative millisecond timestamp.');
    }
    return epochMs;
  }

  private checkRecord(stored: OtpEnrollmentRecord, userId: string): void {
    const corrupt = 'The authenticator record is unreadable.';
    if (stored === null || typeof stored !== 'object') refuse('OTP_STORE_CORRUPT', corrupt);
    if (stored.userId !== userId) refuse('OTP_STORE_CORRUPT', corrupt);
    if (typeof stored.secretEnvelope !== 'string' || !stored.secretEnvelope.length)
      refuse('OTP_STORE_CORRUPT', corrupt);
    const cursor = stored.lastAcceptedStep;
    if (cursor !== null && (!Number.isSafeInteger(cursor) || cursor < 0))
      refuse('OTP_STORE_CORRUPT', corrupt);
  }

  private async read(context: ExecutionContext, userId: string): Promise<OtpEnrollmentRecord> {
    const stored = await this.options.store.load(context, userId);
    if (stored === null) refuse('OTP_ENROLLMENT_MISSING', 'No authenticator is enrolled for this user.');
    this.checkRecord(stored, userId);
    return stored;
  }

  private async seal(secret: string): Promise<string> {
    let envelope: unknown;
    try {
      envelope = await this.options.vault.protect(secret);
    } catch {
      refuse('OTP_SEAL_FAILED', 'The authenticator seed is unreadable.');
    }
    if (typeof envelope !== 'string' || !envelope.length || envelope === secret) {
      refuse('OTP_SEAL_FAILED', 'The authenticator seed is unreadable.');
    }
    return envelope;
  }

  private async unseal(envelope: string): Promise<string> {
    let secret: unknown;
    try {
      secret = await this.options.vault.reveal(envelope);
    } catch {
      refuse('OTP_SEAL_FAILED', 'The authenticator seed is unreadable.');
    }
    if (typeof secret !== 'string' || !/^[A-Za-z2-7]+={0,7}$/.test(secret)) {
      refuse('OTP_SEAL_FAILED', 'The authenticator seed is unreadable.');
    }
    let bytes: number;
    try {
      bytes = decodeBase32(secret).length;
    } catch {
      refuse('OTP_SEAL_FAILED', 'The authenticator seed is unreadable.');
    }
    if (bytes < MIN_SEED_BYTES || bytes > MAX_SEED_BYTES) {
      refuse('OTP_SEAL_FAILED', 'The authenticator seed is unreadable.');
    }
    return secret;
  }
}

Injectable()(OtpService);
Inject(OPTIONS)(OtpService, undefined, 0);

/** Import in the feature modules that verify an authenticator. Options are per application. */
export class OtpModule {
  static forRoot(options: OtpOptions): DynamicModule {
    return {
      module: OtpModule,
      providers: [{ provide: OPTIONS, useValue: prepareOtpOptions(options) }],
    };
  }

  static forRootAsync(options: AsyncOtpOptions): DynamicModule {
    const { imports = [], inject = [], useFactory } = options;
    const provider: FactoryProvider<OtpOptions> = {
      provide: OPTIONS,
      inject: [...inject],
      useFactory: async (...args: Parameters<typeof useFactory>) =>
        prepareOtpOptions(await useFactory(...args)),
    };
    return { module: OtpModule, imports: [...imports], providers: [provider] };
  }
}

Module({ providers: [OtpService], exports: [OtpService] })(OtpModule);
