# API report

## dist/index.d.cts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { ExecutionContext } from "@ever-co/nestjs-context";
import { ModuleManifest } from "@ever-co/nestjs-module";
import { EntityMapping } from "@ever-co/nestjs-orm";
import { EntropySource } from "@ever-co/otp";
/** A batch and a stored digest list are both capped at 100 by the primitive. */
export declare const OTP_MAX_RECOVERY_CODES = 100;
/** Physical table names this module owns. Nothing else writes them. */
export declare const OTP_ENROLLMENT_TABLE = "otp_enrollment";
export declare const OTP_RECOVERY_TABLE = "otp_recovery_code";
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
  readonly insert: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly secretEnvelope: string;
    readonly recoveryDigests: readonly string[];
  }) => Promise<boolean>;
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
  readonly advance: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly expectedStep: number | null;
    readonly acceptedStep: number;
  }) => Promise<boolean>;
  /** Remove the enrollment and, through the declared cascade, its digest set. */
  readonly remove: (context: ExecutionContext, userId: string) => Promise<boolean>;
  /** Read only this user's digests. Never return a digest from another enrollment. */
  readonly loadRecoveryDigests: (context: ExecutionContext, userId: string) => Promise<readonly string[]>;
  /** Delete the previous digest set and insert this one in the same transaction. */
  readonly replaceRecoveryDigests: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly digests: readonly string[];
  }) => Promise<boolean>;
  /** Delete one digest by its key. Return true only when that row was still there. */
  readonly consumeRecoveryDigest: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly digest: string;
  }) => Promise<boolean>;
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
export interface AsyncOtpOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<OtpOptions>, 'useFactory' | 'inject'> {}
/** Reject a miswired host at startup instead of at the first verification. */
export declare function prepareOtpOptions(input: OtpOptions): OtpOptions;
/** Storage declarations for the two tables this module owns. No driver is imported. */
export declare const otpEntityMappings: readonly EntityMapping[];
export declare const otpManifest: ModuleManifest;
/** Static text for `@ever-co/nestjs-http` error rules. No code, seed or value is ever interpolated. */
export interface OtpPublicErrorRule {
  readonly code: string;
  readonly status: number;
  readonly message: string;
}
/** Pass every entry to `HttpErrorFilter` options `rules`. Covers module codes and primitive codes. */
export declare const otpPublicErrorRules: readonly OtpPublicErrorRule[];
/** Injectable authenticator enrollment, verification and recovery for one Nest application. */
export declare class OtpService {
  private readonly options;
  constructor(options: OtpOptions);
  /**
   * Creates the seed, the digest set and one enrollment row, then returns the enrollment URI
   * and the recovery codes. Both are shown once and are never returned by any other method.
   *
   * @param context The authenticated request or job.
   * @param input The user, the account label and an optional batch size.
   * @returns The display-once enrollment URI and the plaintext recovery codes.
   */
  enroll(context: ExecutionContext, input: OtpEnrollInput): Promise<OtpEnrollmentIssued>;
  /**
   * Verifies a time-based code and moves the enrollment cursor with one conditional write.
   * A code that matched an earlier step, a code outside the acceptance band and a code whose
   * write lost a race are all reported as the same rejection on purpose.
   *
   * @param context The authenticated request or job.
   * @param input The user and the typed code.
   * @returns The step that was consumed.
   */
  verify(context: ExecutionContext, input: OtpCodeInput): Promise<OtpStepVerified>;
  /**
   * Consumes one recovery code with a single conditional delete and replaces its digest set
   * so it can never be presented again. A store holding the same digest twice, a digest that
   * is not a lowercase SHA-256 hex value or an empty set is refused before any comparison.
   *
   * @param context The authenticated request or job.
   * @param input The user and the typed recovery code.
   * @returns The user whose recovery code was spent.
   */
  verifyRecoveryCode(context: ExecutionContext, input: OtpCodeInput): Promise<OtpRecoveryVerified>;
  /**
   * Issues a new recovery code set and invalidates the previous one in the same transaction.
   *
   * @param context The authenticated request or job.
   * @param input The user and an optional batch size.
   * @returns The new plaintext recovery codes, shown once.
   */
  resetRecoveryCodes(context: ExecutionContext, input: {
    readonly userId: string;
    readonly recoveryCodeCount?: number;
  }): Promise<OtpRecoveryCodesIssued>;
  /**
   * Enrollment state for a signed-in user. Reads no seed and never calls the vault.
   *
   * @param context The authenticated request or job.
   * @param userId The user being described.
   * @returns Whether an enrollment exists and how many recovery codes remain.
   */
  enrollmentStatus(context: ExecutionContext, userIdInput: string): Promise<OtpEnrollmentStatus>;
  /**
   * Removes the enrollment and its whole digest set.
   *
   * @param context The authenticated request or job.
   * @param userId The user whose enrollment is withdrawn.
   * @returns Whether a row was removed.
   */
  removeEnrollment(context: ExecutionContext, userIdInput: string): Promise<OtpEnrollmentRemoved>;
  private epoch;
  private checkRecord;
  private read;
  private seal;
  private unseal;
}
/** Import in the feature modules that verify an authenticator. Options are per application. */
export declare class OtpModule {
  static forRoot(options: OtpOptions): DynamicModule;
  static forRootAsync(options: AsyncOtpOptions): DynamicModule;
}
```

## dist/index.d.ts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { ExecutionContext } from "@ever-co/nestjs-context";
import { ModuleManifest } from "@ever-co/nestjs-module";
import { EntityMapping } from "@ever-co/nestjs-orm";
import { EntropySource } from "@ever-co/otp";
/** A batch and a stored digest list are both capped at 100 by the primitive. */
export declare const OTP_MAX_RECOVERY_CODES = 100;
/** Physical table names this module owns. Nothing else writes them. */
export declare const OTP_ENROLLMENT_TABLE = "otp_enrollment";
export declare const OTP_RECOVERY_TABLE = "otp_recovery_code";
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
  readonly insert: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly secretEnvelope: string;
    readonly recoveryDigests: readonly string[];
  }) => Promise<boolean>;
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
  readonly advance: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly expectedStep: number | null;
    readonly acceptedStep: number;
  }) => Promise<boolean>;
  /** Remove the enrollment and, through the declared cascade, its digest set. */
  readonly remove: (context: ExecutionContext, userId: string) => Promise<boolean>;
  /** Read only this user's digests. Never return a digest from another enrollment. */
  readonly loadRecoveryDigests: (context: ExecutionContext, userId: string) => Promise<readonly string[]>;
  /** Delete the previous digest set and insert this one in the same transaction. */
  readonly replaceRecoveryDigests: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly digests: readonly string[];
  }) => Promise<boolean>;
  /** Delete one digest by its key. Return true only when that row was still there. */
  readonly consumeRecoveryDigest: (context: ExecutionContext, input: {
    readonly userId: string;
    readonly digest: string;
  }) => Promise<boolean>;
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
export interface AsyncOtpOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<OtpOptions>, 'useFactory' | 'inject'> {}
/** Reject a miswired host at startup instead of at the first verification. */
export declare function prepareOtpOptions(input: OtpOptions): OtpOptions;
/** Storage declarations for the two tables this module owns. No driver is imported. */
export declare const otpEntityMappings: readonly EntityMapping[];
export declare const otpManifest: ModuleManifest;
/** Static text for `@ever-co/nestjs-http` error rules. No code, seed or value is ever interpolated. */
export interface OtpPublicErrorRule {
  readonly code: string;
  readonly status: number;
  readonly message: string;
}
/** Pass every entry to `HttpErrorFilter` options `rules`. Covers module codes and primitive codes. */
export declare const otpPublicErrorRules: readonly OtpPublicErrorRule[];
/** Injectable authenticator enrollment, verification and recovery for one Nest application. */
export declare class OtpService {
  private readonly options;
  constructor(options: OtpOptions);
  /**
   * Creates the seed, the digest set and one enrollment row, then returns the enrollment URI
   * and the recovery codes. Both are shown once and are never returned by any other method.
   *
   * @param context The authenticated request or job.
   * @param input The user, the account label and an optional batch size.
   * @returns The display-once enrollment URI and the plaintext recovery codes.
   */
  enroll(context: ExecutionContext, input: OtpEnrollInput): Promise<OtpEnrollmentIssued>;
  /**
   * Verifies a time-based code and moves the enrollment cursor with one conditional write.
   * A code that matched an earlier step, a code outside the acceptance band and a code whose
   * write lost a race are all reported as the same rejection on purpose.
   *
   * @param context The authenticated request or job.
   * @param input The user and the typed code.
   * @returns The step that was consumed.
   */
  verify(context: ExecutionContext, input: OtpCodeInput): Promise<OtpStepVerified>;
  /**
   * Consumes one recovery code with a single conditional delete and replaces its digest set
   * so it can never be presented again. A store holding the same digest twice, a digest that
   * is not a lowercase SHA-256 hex value or an empty set is refused before any comparison.
   *
   * @param context The authenticated request or job.
   * @param input The user and the typed recovery code.
   * @returns The user whose recovery code was spent.
   */
  verifyRecoveryCode(context: ExecutionContext, input: OtpCodeInput): Promise<OtpRecoveryVerified>;
  /**
   * Issues a new recovery code set and invalidates the previous one in the same transaction.
   *
   * @param context The authenticated request or job.
   * @param input The user and an optional batch size.
   * @returns The new plaintext recovery codes, shown once.
   */
  resetRecoveryCodes(context: ExecutionContext, input: {
    readonly userId: string;
    readonly recoveryCodeCount?: number;
  }): Promise<OtpRecoveryCodesIssued>;
  /**
   * Enrollment state for a signed-in user. Reads no seed and never calls the vault.
   *
   * @param context The authenticated request or job.
   * @param userId The user being described.
   * @returns Whether an enrollment exists and how many recovery codes remain.
   */
  enrollmentStatus(context: ExecutionContext, userIdInput: string): Promise<OtpEnrollmentStatus>;
  /**
   * Removes the enrollment and its whole digest set.
   *
   * @param context The authenticated request or job.
   * @param userId The user whose enrollment is withdrawn.
   * @returns Whether a row was removed.
   */
  removeEnrollment(context: ExecutionContext, userIdInput: string): Promise<OtpEnrollmentRemoved>;
  private epoch;
  private checkRecord;
  private read;
  private seal;
  private unseal;
}
/** Import in the feature modules that verify an authenticator. Options are per application. */
export declare class OtpModule {
  static forRoot(options: OtpOptions): DynamicModule;
  static forRootAsync(options: AsyncOtpOptions): DynamicModule;
}
```
