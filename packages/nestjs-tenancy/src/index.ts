// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { createExecutionContext, type ExecutionContext } from '@ever-co/nestjs-context';

export type ScopeLevel = 'tenant' | 'organization';
export interface TenantEntity { readonly tenantId: string }
export interface OrganizationEntity extends TenantEntity { readonly organizationId: string }
export type FieldValue = string | number | boolean | null;
export type FieldMap = Readonly<Record<string, FieldValue>>;
export type Equality = Readonly<Record<string, Exclude<FieldValue, null>>>;
export type Branches = readonly Equality[];

/** Bind one trusted mapping per table. Every branch is a conjunction. Combine branches with OR. */
export interface PersistenceAdapter<Row extends TenantEntity> {
  readonly fields: readonly string[];
  find(branches: Branches): Promise<readonly Row[]>;
  insert(values: FieldMap): Promise<Row>;
  update(branches: Branches, values: FieldMap): Promise<number>;
  remove(branches: Branches): Promise<number>;
}

export interface ScopedRepository<Row extends TenantEntity> {
  find(context: ExecutionContext, branches: Branches): Promise<readonly Row[]>;
  insert(context: ExecutionContext, values: FieldMap): Promise<Row>;
  update(context: ExecutionContext, branches: Branches, values: FieldMap): Promise<number>;
  remove(context: ExecutionContext, branches: Branches): Promise<number>;
}

function resolveScope(level: ScopeLevel, context: ExecutionContext): Readonly<Record<string, string>> {
  const { tenantId, organizationId } = createExecutionContext(context);
  if (level === 'tenant') return Object.freeze({ tenantId });
  if (!organizationId) throw new TypeError('Missing organization scope');
  return Object.freeze({ tenantId, organizationId });
}

function fieldSet(fields: readonly string[]): Set<string> {
  if (!Array.isArray(fields) || !fields.length) throw new TypeError('Expected mapped fields');
  const reserved = new Set(['tenantid', 'organizationid', 'constructor', 'prototype', '__proto__']);
  const result = new Set<string>();
  for (const field of fields) {
    if (typeof field !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(field) || reserved.has(field.toLowerCase())) {
      throw new TypeError('Invalid or ambiguous mapped field');
    }
    reserved.add(field.toLowerCase());
    result.add(field);
  }
  return result;
}

function readFields(
  input: FieldMap, fields: Set<string>, scope: Readonly<Record<string, string>>, filter: boolean,
): Record<string, FieldValue> {
  if (input === null || typeof input !== 'object' ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new TypeError('Expected a plain field map');
  }
  const result: Record<string, FieldValue> = {};
  for (const key of Reflect.ownKeys(input)) {
    const desc = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== 'string' || !desc?.enumerable || !('value' in desc)) throw new TypeError('Expected data fields');
    const value: unknown = desc.value;
    if (key === 'tenantId' || key === 'organizationId') {
      if (!Object.hasOwn(scope, key) || value !== scope[key]) throw new TypeError('Conflicting scope');
      continue;
    }
    if (!fields.has(key)) throw new TypeError('Unmapped field');
    if (typeof value !== 'string' && typeof value !== 'boolean' &&
        !(typeof value === 'number' && Number.isFinite(value)) && !(value === null && !filter)) {
      throw new TypeError('Unsupported field value');
    }
    result[key] = value;
  }
  return result;
}

/** Use tenant bindings only for genuinely tenant-wide tables. Authorization remains a host check. */
export function createScopedRepository<Row extends OrganizationEntity>(
  level: 'organization', adapter: PersistenceAdapter<Row>,
): ScopedRepository<Row>;
export function createScopedRepository<Row extends TenantEntity>(
  level: 'tenant', adapter: PersistenceAdapter<Row>,
): ScopedRepository<Row>;
export function createScopedRepository<Row extends TenantEntity>(
  level: ScopeLevel, adapter: PersistenceAdapter<Row>,
): ScopedRepository<Row> {
  if (level !== 'tenant' && level !== 'organization') throw new TypeError('Invalid scope level');
  const fields = fieldSet(adapter.fields);

  function bind(context: ExecutionContext) {
    const scope = resolveScope(level, context);
    function filters(input: Branches, writing: boolean): Branches {
      if (!Array.isArray(input) || !input.length) throw new TypeError('Expected filter branches');
      const branches: Equality[] = [];
      const length = input.length;
      for (let i = 0; i < length; i++) {
        const property = Object.getOwnPropertyDescriptor(input, i);
        if (!property || !('value' in property)) throw new TypeError('Expected a dense branch list');
        const data = readFields(property.value, fields, scope, true);
        if (writing && !Object.keys(data).length) throw new TypeError('Refusing unqualified mutation');
        // readFields rejects null in equality predicates, even for drivers that ignore it by default.
        branches.push(Object.freeze({ ...data, ...scope }) as Equality);
      }
      return Object.freeze(branches);
    }
    function values(input: FieldMap): FieldMap {
      const data = readFields(input, fields, scope, false);
      if (!Object.keys(data).length) throw new TypeError('Missing write fields');
      return Object.freeze(data);
    }
    function validate(row: Row): Row {
      if (row.tenantId !== scope.tenantId || (level === 'organization' &&
          (!('organizationId' in row) || row.organizationId !== scope.organizationId))) {
        throw new Error('Adapter returned a row outside scope');
      }
      return row;
    }
    return { scope, filters, values, validate };
  }

  const repository: ScopedRepository<Row> = {
    async find(context, branches) {
      const { filters, validate } = bind(context);
      const rows = await adapter.find(filters(branches, false));
      if (!Array.isArray(rows)) throw new TypeError('Expected adapter rows');
      return Object.freeze(Array.from(rows, validate));
    },
    async insert(context, input) {
      const { scope, values, validate } = bind(context);
      return validate(await adapter.insert(Object.freeze({ ...values(input), ...scope })));
    },
    async update(context, branches, input) {
      const { filters, values } = bind(context);
      return adapter.update(filters(branches, true), values(input));
    },
    async remove(context, branches) {
      return adapter.remove(bind(context).filters(branches, true));
    },
  };
  return Object.freeze(repository);
}
