# Changelog

## 0.2.0

Read the scope columns from the mapping's declaration instead of the binding level, accept a nullable rung column outside the composite key, and translate the kit's `SCOPE_ABSENT` into a null `$or` condition, which `scalar()` accepts only for a property the entity declared nullable.

## 0.1.0

Initial release. Transaction-bound MikroORM repositories with scoped composite keys.
