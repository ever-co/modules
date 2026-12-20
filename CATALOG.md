# Package Catalog

| Package | Version | Description | Runtime dependencies |
| --- | --- | --- | --- |
| [@ever-co/catalog-nestjs](packages/catalog/README.md) | 0.1.0 | Scoped catalog publication reads and atomic product and variant changes for NestJS | @ever-co/nestjs-access@workspace:^, @ever-co/nestjs-context@workspace:^, @ever-co/nestjs-module@workspace:^, @ever-co/nestjs-orm@workspace:^, @nestjs/common@^12.0.0 (peer) |
| [@ever-co/money-nestjs](packages/money/README.md) | 0.1.0 | Injectable exact money operations and host-specific display defaults | @ever-co/money@0.1.1, @ever-co/nestjs-module@workspace:^, @nestjs/common@^12.0.0 (peer) |
| [@ever-co/nestjs-access](packages/nestjs-access/README.md) | 0.1.0 | Scoped permission and feature checks for protected operations | @ever-co/nestjs-context@workspace:^ |
| [@ever-co/nestjs-context](packages/nestjs-context/README.md) | 0.1.0 | Immutable actor and tenant context for requests and background jobs | None |
| [@ever-co/nestjs-events](packages/nestjs-events/README.md) | 0.1.0 | Scoped immutable event envelopes and delivery contracts | None |
| [@ever-co/nestjs-http](packages/nestjs-http/README.md) | 0.1.0 | HTTP error translation, request decoding and bounded pagination for NestJS hosts | @nestjs/common@^12.0.0 (peer) |
| [@ever-co/nestjs-migrations](packages/nestjs-migrations/README.md) | 0.1.0 | Deterministic migration plans, SQL identifiers and a locked release runner | None |
| [@ever-co/nestjs-mikro-orm](packages/nestjs-mikro-orm/README.md) | 0.1.0 | Transaction-bound MikroORM repositories with scoped composite keys | @ever-co/nestjs-orm@workspace:^, @ever-co/nestjs-tenancy@workspace:^, @mikro-orm/core@^6.6.17 \|\| ^7.2.14 (peer) |
| [@ever-co/nestjs-module](packages/nestjs-module/README.md) | 0.1.0 | Host-scoped plugin registration with deterministic dependency ordering | @ever-co/nestjs-access@workspace:^, @ever-co/nestjs-migrations@workspace:^, @nestjs/common@^12.0.0 (peer) |
| [@ever-co/nestjs-orm](packages/nestjs-orm/README.md) | 0.1.1 | Transaction-bound scoped repositories, SQLite coordination and atomic outbox writes | @ever-co/nestjs-context@workspace:^, @ever-co/nestjs-events@workspace:^, @ever-co/nestjs-migrations@workspace:^, @ever-co/nestjs-tenancy@workspace:^, @nestjs/common@^12.0.0 (peer) |
| [@ever-co/nestjs-query](packages/nestjs-query/README.md) | 0.1.0 | Scoped scalar list queries for TypeORM and MikroORM | @ever-co/nestjs-context@workspace:^, @ever-co/query@0.1.0 |
| [@ever-co/nestjs-tenancy](packages/nestjs-tenancy/README.md) | 0.1.0 | Scope every equality branch and write to an authenticated tenant or organization | @ever-co/nestjs-context@workspace:^ |
| [@ever-co/nestjs-testing](packages/nestjs-testing/README.md) | 0.1.0 | Deterministic schema comparisons for module integration tests | None |
| [@ever-co/nestjs-typeorm](packages/nestjs-typeorm/README.md) | 0.1.0 | Transaction-bound TypeORM repositories with scoped composite keys | @ever-co/nestjs-orm@workspace:^, @ever-co/nestjs-tenancy@workspace:^, typeorm@^1.1.2 (peer) |
| [@ever-co/otp-nestjs](packages/otp/README.md) | 0.1.0 | Injectable authenticator enrollment, verification and single-use recovery codes for NestJS hosts | @ever-co/errors@0.1.0, @ever-co/nestjs-context@workspace:^, @ever-co/nestjs-module@workspace:^, @ever-co/nestjs-orm@workspace:^, @ever-co/otp@0.1.0, @nestjs/common@^12.0.0 (peer) |

## Rust crates

| Crate | Version | Description | Runtime dependencies |
| --- | --- | --- | --- |
| [ever-module-access](crates/access/README.md) | 0.1.0 | Scoped permission and feature checks for protected operations | ever-module-context@^0.1.0 |
| [ever-module-context](crates/context/README.md) | 0.1.0 | Explicit request and job context with tenant, actor and permission boundaries | icu_locale@^2.4.0, serde@^1 |
| [ever-module-events](crates/events/README.md) | 0.1.0 | Scoped event snapshots and asynchronous delivery ports for plugin hosts | serde@^1, serde_json@^1 |
| [ever-module-migrations](crates/migrations/README.md) | 0.1.0 | Verified migration plans and a host-locked release runner | None |
| [ever-module-registry](crates/registry/README.md) | 0.1.0 | Host-local plugin registration with deterministic dependency and migration order | ever-module-access@^0.1.0, ever-module-migrations@^0.1.0 |
| [ever-module-repository-sea-orm](crates/repository-sea-orm/README.md) | 0.1.0 | Scoped text repositories and transactional outbox writes for SeaORM | ever-module-context@^0.1.0, sea-orm@^2.0.4, tokio@^1.54.2 |
