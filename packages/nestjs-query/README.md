# @ever-co/nestjs-query

Build a scalar list read from a trusted resource declaration, an authenticated execution context and raw query parameters. The host chooses the entity and runs the read in its transaction. No ORM is loaded on import.

```ts
import * as typeorm from 'typeorm';
import { planList, type ListResource } from '@ever-co/nestjs-query';

const columns = ['id', 'score', 'label'];
const stock: ListResource = {
  level: 'organization', columns, cursorColumns: ['score'],
  schema: {
    resource: 'stock', filterable: columns, sortable: columns, selectable: columns,
    kinds: { id: 'ID', score: 'NUMBER', label: 'STRING' }, defaultSort: ['-score', 'id'],
  },
};
const plan = planList(context, stock, { filter: { score: { gte: 5 } }, fields: 'id,label' });
const rows = await repository.find(plan.typeOrm(typeorm));
const result = plan.finish(rows);
```

With a MikroORM manager, use `const { where, options } = plan.mikroOrm()` and pass the result of `await manager.find(Stock, where, options)` to `plan.finish`. Finish checks scope, restores display order for backward pages and removes internal columns. Use a fresh manager for each transaction. Never expose the raw database rows.

Choose an entity with plain scalar properties and a unique string `id` within the declared scope. Map case-sensitive tenant and organization identifiers, with no eager relations. Use organization scope for every table with an organization key. The host authorizes the operation, binds any dynamic field registry for this request and lists only permitted columns. Keep secrets and scope columns out of the mapping. Never take that mapping from request data.

Use non-null cursor columns with a stable database order. A cursor can carry one sort value and an id. Use offset paging for longer orders. See the [query contract](../../spec/query/README.md) for limits and unsupported features.
