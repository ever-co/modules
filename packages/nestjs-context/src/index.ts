// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
export type ActorKind = 'user' | 'service' | 'system';

export interface Actor {
  readonly id: string;
  readonly kind: ActorKind;
}

export interface ExecutionContext {
  readonly tenantId: string;
  readonly organizationId?: string;
  readonly actor: Actor;
  readonly permissions: readonly string[];
  readonly locale: string;
  readonly correlationId: string;
}

export interface ContextProvider {
  current(): ExecutionContext;
}

/** A host binds this token to a request-scoped ContextProvider. */
export const EXECUTION_CONTEXT = Symbol.for('@ever-co/nestjs-context/provider');

function identifier(value: string, field: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value || /\p{Cc}/u.test(value)) {
    throw new TypeError(field);
  }
  return value;
}

/** Copy one authenticated request or job. Never retain ambient state or add a permission. */
export function createExecutionContext(input: ExecutionContext): ExecutionContext {
  if (input === null || typeof input !== 'object') throw new TypeError('context');
  const { tenantId, organizationId, actor, permissions, locale, correlationId } = input;
  if (!actor || typeof actor !== 'object') throw new TypeError('actor');
  const { kind, id } = actor;
  if (kind !== 'user' && kind !== 'service' && kind !== 'system') throw new TypeError('actor.kind');
  if (!Array.isArray(permissions)) throw new TypeError('permissions');
  const keys = new Set<string>();
  for (const key of permissions) keys.add(identifier(key, 'permissions'));

  let canonicalLocale: string | undefined;
  try {
    canonicalLocale = typeof locale === 'string' ? Intl.getCanonicalLocales(locale)[0] : undefined;
  } catch {
    throw new TypeError('locale');
  }
  if (!canonicalLocale) throw new TypeError('locale');

  return Object.freeze({
    tenantId: identifier(tenantId, 'tenantId'),
    ...(organizationId === undefined ? {} : { organizationId: identifier(organizationId, 'organizationId') }),
    actor: Object.freeze({ id: identifier(id, 'actor.id'), kind }),
    permissions: Object.freeze([...keys]),
    locale: canonicalLocale,
    correlationId: identifier(correlationId, 'correlationId'),
  });
}
