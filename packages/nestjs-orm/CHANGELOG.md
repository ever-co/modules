# Changelog

## Unreleased

`StorageIndex` gained a covering predicate. `where` is a non-empty conjunction of tests over columns the mapping declares: `is-null`, `is-not-null`, and `eq`, `not-eq`, `in` or `not-in` against a literal of that column's storage type. `indexDdl` renders one declaration as the statement a migration must run in a named dialect, and reports a dialect that cannot build the predicate instead of rendering the plain index. A partial unique index is no longer accepted as a foreign-key target. Expression columns, generated columns, index methods and null-distinctness options stay refused.

## 0.1.1

Add a driver-independent entity mapping with ordered keys, typed defaults and explicit scope. Existing repository registrations remain unchanged.

## 0.1.0

Initial release. Transaction-bound scoped repositories, SQLite coordination and atomic outbox writes.
