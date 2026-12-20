# Changelog

## Unreleased

- `RegistryError` is no longer `Copy`: it wraps `MigrationError`, which now carries the id (and, for a
  claim conflict, the table and owner) of the migration it refused.
- A module whose migration claims a table another module already owns is refused at registration.

## 0.1.0

- Validate host-local module declarations and plan startup independently of migrations.
