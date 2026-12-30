# Changelog

## Unreleased

- Check mapped values on reads and after inserts. A stored integer outside the JavaScript safe range now fails the transaction. Check existing data and use a separate exact mapping for wider integers before upgrading.

## 0.1.0

Initial release. Transaction-bound MikroORM repositories with scoped composite keys.
