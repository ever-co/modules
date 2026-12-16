// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { createExecutionContext, type ExecutionContext } from '@ever-co/nestjs-context';
import {
  API_QUERY_LIMITS, ApiQueryError, CursorCodec, applyProjection, isApiQuerySchema,
  parseFilter, toApiQuery, toSkip, type ApiQueryParams, type ApiQuerySchema,
  type DynamicQueryFieldRef, type FilterNode, type FilterOperator, type SortKey,
} from '@ever-co/query';

export interface ListResource {
  readonly level: 'tenant' | 'organization';
  readonly schema: ApiQuerySchema;
  /** Trusted scalar entity properties. Omit scope columns, relations and sensitive data. */
  readonly columns: readonly string[];
  /** A non-null leading column followed by id can resume a two-value cursor. */
  readonly cursorColumns?: readonly string[];
  /** Resolve field references inside this request. Return a mapped scalar property. */
  readonly resolveColumn?: (field: DynamicQueryFieldRef) => string | undefined;
}

type Row = Record<string, unknown>;
type ScopedRow = { readonly tenantId: string; readonly organizationId?: string | null };
type Direction = SortKey['direction'];
type Order = Record<string, Direction>;
type Predicate = { field: string; op: FilterOperator; value: unknown };
type Branch = Predicate[];

/** Supply the installed driver's operator functions. No ORM is loaded at module import time. */
export interface TypeOrmOperators<Op> {
  Equal(value: unknown): Op;
  Not(value: Op): Op;
  In(values: readonly unknown[]): Op;
  Between(low: unknown, high: unknown): Op;
  IsNull(): Op;
  Like(pattern: string): Op;
  MoreThan(value: unknown): Op;
  LessThan(value: unknown): Op;
  MoreThanOrEqual(value: unknown): Op;
  LessThanOrEqual(value: unknown): Op;
  And(...values: Op[]): Op;
}

export interface ListPlan {
  readonly typeOrm: <Op>(driver: TypeOrmOperators<Op>) => {
    where: Row[]; order: Order; select: Record<string, true>; skip: number; take: number;
  };
  readonly mikroOrm: () => {
    where: Row; options: { orderBy: Order; fields: string[]; offset: number; limit: number };
  };
  /** Check returned scope, restore display order and expose only selected public properties. */
  readonly finish: (rows: readonly ScopedRow[]) => readonly Row[];
}

function invalid(message: string): never {
  throw new ApiQueryError('VALIDATION_FAILED', message);
}
function unsupported(): never {
  throw new ApiQueryError('QUERY_UNSUPPORTED_OPERATOR', 'This operation needs a resource-specific adapter.');
}
function overflow(): never {
  throw new ApiQueryError('QUERY_NESTING_LIMIT_EXCEEDED', 'The expanded filter exceeds the query budget.');
}

function alternatives(node: FilterNode, column: (name: string, ref?: DynamicQueryFieldRef) => string): Branch[] {
  if (node.kind === 'condition') {
    const { op, value, path, dynamic } = node;
    if (op === 'contains' || op === 'ilike') unsupported();
    if (Array.isArray(value) ? !value.length || !value.every(scalar) : !scalar(value)) unsupported();
    return [[{ field: column(path.join('.'), dynamic), op, value }]];
  }
  if (node.negated || !node.children.length) invalid('Expected a non-empty positive filter group.');
  let branches: Branch[] = node.kind === 'and' ? [[]] : [];
  for (const child of node.children) {
    const right = alternatives(child, column);
    const count = node.kind === 'and' ? branches.length * right.length : branches.length + right.length;
    if (count > API_QUERY_LIMITS.filterDisjunctions) overflow();
    branches = node.kind === 'and'
      ? branches.flatMap(a => right.map(b => a.concat(b)))
      : branches.concat(right);
    budget(branches);
  }
  return branches;
}

function scalar(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
}

function budget(branches: Branch[]): void {
  if (branches.length > API_QUERY_LIMITS.filterDisjunctions) overflow();
  let parameters = 0;
  for (const branch of branches) {
    parameters += 2;
    for (const { value } of branch) parameters += Array.isArray(value) ? value.length : 1;
    if (parameters > 900) overflow();
  }
}

function typePredicate<Op>(driver: TypeOrmOperators<Op>, { op, value }: Predicate): Op {
  switch (op) {
    case 'eq': return driver.Equal(value);
    case 'ne': return driver.Not(driver.Equal(value));
    case 'isNull': return value ? driver.IsNull() : driver.Not(driver.IsNull());
    case 'in': return driver.In([...(value as unknown[])]);
    case 'nin': return driver.Not(driver.In([...(value as unknown[])]));
    case 'gt': return driver.MoreThan(value);
    case 'gte': return driver.MoreThanOrEqual(value);
    case 'lt': return driver.LessThan(value);
    case 'lte': return driver.LessThanOrEqual(value);
    case 'like': return driver.Like(String(value));
    case 'between': {
      const [low, high] = value as unknown[];
      return driver.Between(low, high);
    }
    default: return unsupported();
  }
}

function mikroPredicate({ field, op, value }: Predicate): Row {
  if (op === 'isNull') return { [field]: { [value ? '$eq' : '$ne']: null } };
  if (op === 'between') {
    const [low, high] = value as unknown[];
    return { [field]: { $gte: low, $lte: high } };
  }
  return { [field]: { ['$' + op]: Array.isArray(value) ? [...value] : value } };
}

function beyond(direction: Direction): FilterOperator {
  return direction === 'ASC' ? 'gt' : 'lt';
}

function resume(resource: ListResource, keys: readonly SortKey[], order: Order, token: string): Branch[] {
  const first = keys[0];
  const bad = () => new ApiQueryError('QUERY_CURSOR_INVALID', 'Expected a resumable scalar order.');
  if (!first || keys.length > 2 || keys.some(k => k.dynamic) ||
      (keys.length === 2 && keys[1]?.field !== 'id')) throw bad();
  const { id, sortValue } = CursorCodec.decodeForSort(token, keys);
  const tie: Predicate = { field: 'id', op: beyond(order.id!), value: id };
  const field = first.field;
  if (field === 'id') {
    if (sortValue !== id) throw bad();
    return [[tie]];
  }
  if (!resource.cursorColumns?.includes(field)) throw bad();
  const kind = resource.schema.kinds?.[field];
  if (!kind || kind === 'JSON' || kind === 'BOOLEAN') throw bad();
  const check = parseFilter({ [field]: { eq: sortValue } }, {
    resource: resource.schema.resource, filterable: [field], kinds: { [field]: kind },
  });
  if (check?.kind !== 'condition' || !scalar(check.value)) throw bad();
  const value = check.value;
  return [[{ field, op: beyond(order[field]!), value }], [{ field, op: 'eq', value }, tie]];
}

/** Compile a request against an authenticated context and a trusted table mapping. */
export function planList(context: ExecutionContext, resource: ListResource, params: ApiQueryParams): ListPlan {
  const { tenantId, organizationId } = createExecutionContext(context);
  const { level, schema, columns } = resource;
  if (level !== 'tenant' && level !== 'organization') invalid('Expected a scope level.');
  if (level === 'organization' && !organizationId) invalid('Organization scope is required.');
  const scope = level === 'organization' ? { tenantId, organizationId } : { tenantId };
  if (!isApiQuerySchema(schema) || !schema.sortable || !schema.filterable || !schema.selectable ||
      !schema.selectable.length || !Array.isArray(columns) || !columns.includes('id')) {
    invalid('Expected explicit list permissions and an id column.');
  }
  const reserved = new Set(['tenantid', 'organizationid', 'constructor', 'prototype', 'proto']);
  for (const name of columns) {
    if (typeof name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) invalid('Expected a scalar column.');
    const key = name.toLowerCase().replaceAll('_', '');
    if (reserved.has(key)) invalid('Duplicate or reserved column.');
    reserved.add(key);
  }
  function column(name: string, ref?: DynamicQueryFieldRef): string {
    const field = ref ? resource.resolveColumn?.(ref) : name;
    if (!field || !columns.includes(field)) invalid('Expected an authorized scalar property.');
    return field;
  }

  const query = toApiQuery(params, schema);
  if (query.q || query.withDeleted || query.expand.length) unsupported();
  const selected = (query.fields?.paths ?? schema.selectable).map(name => column(name));
  if (!selected.length) invalid('An empty projection is not allowed.');
  const { sort, page } = query;
  const reverse = page.mode === 'CURSOR' && Boolean(page.before);
  const order: Order = {};
  for (const key of sort) {
    const name = column(key.field, key.dynamic);
    if (Object.hasOwn(order, name)) invalid('Duplicate sort property.');
    order[name] = reverse ? (key.direction === 'DESC' ? 'ASC' : 'DESC') : key.direction;
  }
  order.id ??= reverse ? 'DESC' : 'ASC';
  const fields = [...new Set([...Object.keys(scope), ...Object.keys(order), ...selected])];
  let branches = query.filter ? alternatives(query.filter, column) : [[]];
  if (page.mode === 'CURSOR') {
    const next = resume(resource, sort, order, (page.after ?? page.before)!);
    branches = branches.flatMap(a => next.map(b => a.concat(b)));
  }
  budget(branches);
  const offset = toSkip(query);
  const limit = page.limit;

  return {
    typeOrm<Op>(driver: TypeOrmOperators<Op>) {
      const where = branches.map(branch => {
        const predicates = new Map<string, Op[]>();
        for (const term of branch) {
          const values = predicates.get(term.field) ?? [];
          values.push(typePredicate(driver, term));
          predicates.set(term.field, values);
        }
        const terms: Row = { ...scope };
        for (const [field, values] of predicates) {
          terms[field] = values.length === 1 ? values[0] : driver.And(...values);
        }
        return terms;
      });
      const select: Record<string, true> = {};
      for (const name of fields) select[name] = true;
      return { where, order: { ...order }, select, skip: offset, take: limit };
    },
    mikroOrm() {
      const clauses = branches.map(branch =>
        branch.length ? { $and: [{ ...scope }, ...branch.map(mikroPredicate)] } : { ...scope });
      const where = clauses.length === 1 ? clauses[0]! : { $or: clauses };
      return { where, options: { orderBy: { ...order }, fields: [...fields], offset, limit } };
    },
    finish(rows) {
      if (rows.length > limit || rows.some(row => row.tenantId !== tenantId ||
          (level === 'organization' && row.organizationId !== organizationId))) {
        invalid('The result exceeds its requested scope.');
      }
      return applyProjection(reverse ? [...rows].reverse() : rows, { paths: selected });
    },
  };
}
