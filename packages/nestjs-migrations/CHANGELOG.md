# Changelog

## Unreleased

- Added `runVerifiedMigrations` to verify every migration input before taking the release lock and execute the same validated plan.

- Added `verifyMigrationInputs` to check a reviewed release against the files staged for every migration, including imports. Ledger fields stay unchanged.
- Each migration must declare its tables and a positive mutation budget. The ledger rejects ownership conflicts and changes to either field. Existing descriptors and stored records need both fields before upgrading.
- Claims use the same 63-byte UTF-8 limit and canonical table order as the Rust ledger.

## 0.1.0

Initial release. Deterministic migration plans, SQL identifiers and a locked release runner.
