# @ever-co/nestjs-access

Declare permission and feature keys for one module. Register the manifests once at startup and inject the host's permission checker and feature gate using the exported tokens. The host resolves membership for the authenticated tenant and organization. A feature cannot grant a permission.

```ts
import { defineAccessManifest, isAllowed } from '@ever-co/nestjs-access';

const stock = defineAccessManifest({
  namespace: 'stock',
  permissions: ['stock.read'],
  features: ['stock.enabled'],
});

const allowed = await isAllowed(stock, context.current(), {
  allOf: ['stock.read'],
  features: ['stock.enabled'],
}, policy);
```

Pass a trusted manifest and requirements from the operation definition. Never populate them from the request body. Each lowercase dot-separated segment starts with a letter and may use internal hyphens. The first segment names the module. Duplicate keys and duplicate namespace owners fail registration.

Use this check for protected operations in HTTP handlers, resolvers and workers. A check requires at least one permission. Missing context, undeclared keys, a failed callback or a result other than literal true denies access. The host should record provider failures in its own policy implementation. Intentionally public routes use a separate host declaration.
