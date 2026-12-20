# Changelog

## 0.2.0

Read the scope columns from the mapping's declaration instead of the binding level, accept a nullable rung column outside the composite key, and translate the kit's `SCOPE_ABSENT` into TypeORM's `IsNull()` after the value gate has accepted it. `IsNull` is the first runtime value this package imports from `typeorm`, its existing optional peer.

## 0.1.0

Initial release. Transaction-bound TypeORM repositories with scoped composite keys.
