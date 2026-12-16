# @ever-co/nestjs-module

Register trusted plugins in a NestJS host. Each module declares the tables it owns, access vocabulary, migration descriptors, dependencies and optional schema text. Registration is local to the importing host. No process-wide configuration is read.

```ts
import { ModuleRegistryModule, defineModuleManifest } from '@ever-co/nestjs-module';

const stock = defineModuleManifest({
  namespace: 'stock', entities: ['stock_item'], migrations: [], requires: [],
  permissions: ['stock.read'], features: ['stock.active'], schema: '',
});

const registration = ModuleRegistryModule.forRoot({ manifests: [stock] });
```

Include the registration in the host module's imports and inject `MODULE_REGISTRY`. Use `forRootAsync({ imports, inject, useFactory })` to resolve configuration from host providers. The factory returns or resolves to the same options. The host supplies the NestJS runtime and its peers.

Use `buildModuleRegistry(manifests)` to check the release before boot. Register dependencies before dependants, choosing the lexically first available namespace at each step. Table names are compared without case to avoid collisions between drivers. The chronological migration plan is independent of plugin startup order. Reject missing dependencies, cycles, duplicate ownership, conflicting access keys and duplicate migration IDs.

The registry exposes frozen data. It grants no permissions, loads no external code and never runs migrations. The host binds actual entity classes, verifies schema composition and selects transport entry points explicitly.
