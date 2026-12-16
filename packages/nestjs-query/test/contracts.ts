// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import * as typeorm from 'typeorm';
import type { ExecutionContext } from '@ever-co/nestjs-context';
import { planList, type ListResource } from '../src/index';

interface Stock { id: string; score: number; label: string; tenantId: string; organizationId: string }
declare const repository: typeorm.Repository<Stock>;
declare const context: ExecutionContext;
declare const binding: ListResource;
const plan = planList(context, binding, { sort: '-score,id' });
const options = plan.typeOrm(typeorm);
void repository.find(options).then(rows => plan.finish(rows));
const offset: number = options.skip;
const limit: number = plan.mikroOrm().options.limit;
void [offset, limit];
// @ts-expect-error A plan always needs an authenticated context.
planList(undefined, binding, {});
// @ts-expect-error The scope cannot be supplied by a query parameter.
planList(context, binding, { tenantId: 'other' });
