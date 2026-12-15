# @ever-co/nestjs-context

Create a frozen scope after verifying a request or authenticating a job. Bind a request-scoped provider to `EXECUTION_CONTEXT` in the host. A job must supply its own scope. The factory checks shape only. The host checks membership and decides which permissions to grant.

```ts
import { createExecutionContext } from '@ever-co/nestjs-context';

const scope = createExecutionContext({
  tenantId: 'north',
  actor: { id: 'warehouse', kind: 'service' },
  permissions: ['stock.read'],
  locale: 'en-GB',
  correlationId: 'request-19',
});
```

Omitting an organization identifies a tenant-level operation. A repository that requires an organization must reject that context. Never interpret absence as a wildcard.
