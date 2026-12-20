# @ever-co/otp-nestjs

Enroll an authenticator, verify a time-based code and spend a recovery code in a NestJS application. Encoding, HMAC-SHA-1 verification and the recovery digests come from `@ever-co/otp`. This package owns the enrollment cursor, the recovery digest set and the storage contract that makes a code single use.

```ts
import { OtpModule, OtpService } from '@ever-co/otp-nestjs';

const registration = OtpModule.forRoot({
  issuer: 'Example',                                              // the label authenticator apps show
  entropy: size => crypto.getRandomValues(new Uint8Array(size)),  // your byte source, there is no default
  clock: { nowEpochMs: () => Date.now() },                        // the module reads no wall clock
  vault: seedVault,                                               // protect and reveal a seed
  store: enrollmentStore,                                         // the two tables this module owns
});

async function verify(service: OtpService, context: ExecutionContext, userId: string, code: string) {
  const verified = await service.verify(context, { userId, code });
  return verified.acceptedStep;
}
```

Import `OtpModule` in each feature module that verifies a code; it is not global. `OtpModule.forRootAsync({ imports, inject, useFactory })` builds the options from other providers. Every option is required. A missing or malformed `issuer`, `entropy`, `clock`, `vault` or `store` fails at startup with a `TypeError`, never at the first verification.

## Scope

Each call takes an authenticated `ExecutionContext` and the user id it acts on. The tenant comes from the context and is validated with `@ever-co/nestjs-context`; a typed user id is checked for length and control characters. Nothing is read from ambient request state, and no function reads the clock: the injected `clock` is the only time source, so a device that is minutes off never changes what this module accepts.

## Single use

One enrollment per user per tenant. The module stores the last accepted step, not a used-code list, and it only ever moves that value through `store.advance`, which must be a single conditional write scoped to the tenant, the user and the cursor the module read. A write that does not land is reported as `OTP_CODE_REJECTED`, so two replicas verifying the same code grant exactly one success. A code whose step is older than or equal to the cursor, and a code outside the one-step drift band of the injected clock, are reported the same way on purpose: separating them would tell a code thief that the stolen code was correct.

The module has no knob that widens the acceptance band, no client-supplied timestamp and no path that writes a cursor unconditionally.

## Seeds and recovery codes

The seed is created by `@ever-co/otp` from the injected byte source, handed to the injected `vault` and stored only as whatever `vault.protect` returns. A vault that returns the seed unchanged is refused with `OTP_SEAL_FAILED` before anything is written. The enrollment URI and the recovery codes are returned once, by `enroll` and `resetRecoveryCodes`; `enrollmentStatus` reports only whether an enrollment exists and how many recovery codes remain.

Recovery codes are stored as lowercase SHA-256 hex digests, one row per digest, 1 to 100 per enrollment. A digest is spent with a single conditional delete; a second presentation, a lost delete, a digest stored twice, a digest that is not well formed or an empty set all fail closed. Replacing the set invalidates every earlier digest for that enrollment.

## Storage, manifest and errors

`otpEntityMappings` declares `otp_enrollment` and `otp_recovery_code` through `@ever-co/nestjs-orm`'s `defineEntityCatalog`. No driver is imported. The module implements no SQL: the host writes the migration and the adapters behind `store`, and passes the declarations to its own schema check. Register `otpManifest` with the host module registry. It declares the two tables and the keys `otp.enroll`, `otp.verify`, `otp.recovery` and `otp.reset`; declaring them grants nothing, the host enforces them with `isAllowed` and its own `PermissionChecker` before calling this service. The module declares no permissions enforcement of its own and no endpoints.

Pass `otpPublicErrorRules` to `HttpErrorFilter` as `rules`. It carries a static message and status for every code the module and the primitive can raise, including `OTP_SCOPE_REQUIRED` (403), `OTP_CODE_INVALID` and `OTP_CODE_REJECTED` and `OTP_RECOVERY_INVALID` (401), `OTP_ENROLLMENT_MISSING` (404), `OTP_ENROLLMENT_EXISTS` (409), `OTP_STORE_CORRUPT`, `OTP_SEAL_FAILED` and `OTP_CLOCK_SKEW` (500) and `OTP_ENTROPY_FAILED` (503). No error message, detail or log line carries a seed, a code, an enrollment URI or a digest supplied by a caller.

## What this module never does

It grants no session and issues no token: an accepted step or a spent recovery code is an answer, not a login. It keeps no failed-attempt counter, no lockout and no throttle, and it emits no `Retry-After`; failed-attempt counting, lockout, rate limiting, enrollment expiry, MFA toggles, QR rendering and the pending-enrollment session belong to the host and its own tables. It has no table, column or option for any of that.
