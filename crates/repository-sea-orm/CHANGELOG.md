# Changelog

## 0.2.0

`Scope::Global` is the weakest rung: a `Row` value is now `Option<String>`, a rung below the binding is written as `NULL` and read as `IS NULL`, and writing an installation row requires a service or system actor holding `scope:global:write`.

## 0.1.0

Add scoped text repositories, transaction admission and outbox writes for the three opt-in SQL drivers.
