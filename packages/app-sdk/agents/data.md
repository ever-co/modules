# Needs and migrations

Describe the storage the app needs in `spec.needs`. Name the supported engines and migration directory. Check what the intended runtime supplies. If a binding, engine or migration phase is unavailable, report the gap before proposing a deployment. Never contact a shared database from a local test.

## Expand first

An `expand` migration is additive. Add the new representation, keep the old one usable, backfill disposable data, and test both app versions against the expanded schema. Check that running the backfill twice is safe. Use parameters for SQL and enforce the caller’s workspace and ownership on every read and write.

## Contract separately

A `contract` migration removes, renames or tightens data. Explain why it is necessary. For SQL files, mark the first line `-- ever: contract`. When the tool cannot add that line, list the file under `needs[].migrations.contract`. Check that the preceding release no longer needs the old representation. Demonstrate export, restore and comparison on disposable storage.

Record the data impact and recovery procedure in the [security review](security.md). Stop for a person before changing live data.
