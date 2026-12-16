// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { createExecutionContext, type ExecutionContext } from '@ever-co/nestjs-context';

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
export const PERMISSION_CHECKER = Symbol.for('@ever-co/nestjs-access/permission-checker');
export const FEATURE_GATE = Symbol.for('@ever-co/nestjs-access/feature-gate');

const segment = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function keys(input: readonly string[]): readonly string[] {
  if (!Array.isArray(input)) throw new TypeError('Expected an array of access keys');
  const copy = [...input];
  if (copy.some(key => typeof key !== 'string')) throw new TypeError('Expected string access keys');
  return Object.freeze(copy);
}

/** Snapshot the declared vocabulary. A declaration on its own grants no rights. */
export function defineAccessManifest(input: AccessManifest): AccessManifest {
  const { namespace, permissions: rawPermissions, features: rawFeatures } = input;
  if (typeof namespace !== 'string' || !segment.test(namespace)) throw new TypeError('Invalid namespace');
  const permissions = keys(rawPermissions);
  const features = keys(rawFeatures);
  const seen = new Set<string>();
  for (const key of [...permissions, ...features]) {
    const [owner, ...parts] = key.split('.');
    if (owner !== namespace || !parts.length || parts.some(part => !segment.test(part))) {
      throw new TypeError('Expected a namespaced access key');
    }
    if (seen.has(key)) throw new TypeError('Duplicate access key');
    seen.add(key);
  }
  return Object.freeze({ namespace, permissions, features });
}

/** Register a single owner per namespace at host startup. */
export function registerAccessManifests(inputs: readonly AccessManifest[]): readonly AccessManifest[] {
  const namespaces = new Set<string>();
  const manifests = [];
  for (const input of inputs) {
    const manifest = defineAccessManifest(input);
    if (namespaces.has(manifest.namespace)) throw new TypeError('Duplicate namespace');
    namespaces.add(manifest.namespace);
    manifests.push(manifest);
  }
  return Object.freeze(manifests);
}

/** All registered checks must explicitly allow the authenticated operation. */
export async function isAllowed(
  declaration: AccessManifest,
  context: ExecutionContext,
  requirements: AccessRequirements,
  policy: AccessPolicy,
): Promise<boolean> {
  try {
    const manifest = defineAccessManifest(declaration);
    const scope = createExecutionContext(context);
    const permissions = keys(requirements.allOf);
    const features = keys(requirements.features);
    if (!permissions.length || !permissions.every(key => manifest.permissions.includes(key)) ||
        !features.every(key => manifest.features.includes(key))) return false;

    for (const key of permissions) {
      if (await policy.checkPermission(scope, key) !== true) return false;
    }
    for (const key of features) {
      if (await policy.checkFeature(scope, key) !== true) return false;
    }
    return true;
  } catch {
    return false;
  }
}
