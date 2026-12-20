# Changelog

## Unreleased

- Every migration declares the tables it touches and the rows it may mutate: `MigrationRecord::new`
  takes `tables` and `budget` and refuses a record missing either, and a plan refuses one table
  claimed by two owners (`migration_ledger`). `MigrationError` is no longer `Copy`.

## 0.1.0

- Validate migration plans and run them under an exclusive host lease.
