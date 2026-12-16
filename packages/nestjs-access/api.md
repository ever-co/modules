# API report

## dist/index.d.cts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
export interface AccessManifest {
  readonly namespace: string;
  readonly permissions: readonly string[];
  readonly features: readonly string[];
}
export interface AccessRequirements {
  readonly allOf: readonly string[];
  readonly features: readonly string[];
}
export interface PermissionChecker {
  checkPermission(context: ExecutionContext, key: string): Promise<boolean>;
}
export interface FeatureGate {
  checkFeature(context: ExecutionContext, key: string): Promise<boolean>;
}
export type AccessPolicy = PermissionChecker & FeatureGate;
export declare const PERMISSION_CHECKER: unique symbol;
export declare const FEATURE_GATE: unique symbol;
/** Snapshot the declared vocabulary. A declaration on its own grants no rights. */
export declare function defineAccessManifest(input: AccessManifest): AccessManifest;
/** Register a single owner per namespace at host startup. */
export declare function registerAccessManifests(inputs: readonly AccessManifest[]): readonly AccessManifest[];
/** All registered checks must explicitly allow the authenticated operation. */
export declare function isAllowed(declaration: AccessManifest, context: ExecutionContext, requirements: AccessRequirements, policy: AccessPolicy): Promise<boolean>;
```

## dist/index.d.ts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
export interface AccessManifest {
  readonly namespace: string;
  readonly permissions: readonly string[];
  readonly features: readonly string[];
}
export interface AccessRequirements {
  readonly allOf: readonly string[];
  readonly features: readonly string[];
}
export interface PermissionChecker {
  checkPermission(context: ExecutionContext, key: string): Promise<boolean>;
}
export interface FeatureGate {
  checkFeature(context: ExecutionContext, key: string): Promise<boolean>;
}
export type AccessPolicy = PermissionChecker & FeatureGate;
export declare const PERMISSION_CHECKER: unique symbol;
export declare const FEATURE_GATE: unique symbol;
/** Snapshot the declared vocabulary. A declaration on its own grants no rights. */
export declare function defineAccessManifest(input: AccessManifest): AccessManifest;
/** Register a single owner per namespace at host startup. */
export declare function registerAccessManifests(inputs: readonly AccessManifest[]): readonly AccessManifest[];
/** All registered checks must explicitly allow the authenticated operation. */
export declare function isAllowed(declaration: AccessManifest, context: ExecutionContext, requirements: AccessRequirements, policy: AccessPolicy): Promise<boolean>;
```
