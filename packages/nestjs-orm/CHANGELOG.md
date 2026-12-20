# Changelog

## 0.3.0

Bind a rung. `OrmHost.bind` gains a `ScopeSpec` overload and records the declaration with the binding, so a consumer cannot choose a rung the table does not have; `UnitOfWork.repository()` gains `reassign`. A `global` binding needs the declaration the mapping made.

## 0.2.0

A mapping may declare the rungs its rows sit at (`scope.rungs`), a scope column may be null only for a rung below the level it identifies, a `SET NULL` action may no longer null a scope column, a unique index over a nullable scope column is refused as a reference target, and `scopeSpec()` reports the declaration as one value. Document columns take the names the host already uses: `jsonb`, `json`, `simple-json`.

## 0.1.1

Add a driver-independent entity mapping with ordered keys, typed defaults and explicit scope. Existing repository registrations remain unchanged.

## 0.1.0

Initial release. Transaction-bound scoped repositories, SQLite coordination and atomic outbox writes.
