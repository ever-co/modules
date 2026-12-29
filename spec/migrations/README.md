# Migration plans

## Ledger

Each migration claims at least one table and declares a positive integer mutation budget through 9007199254740991. Store each table once, sorted by unsigned UTF-8 bytes. Each name must encode as valid UTF-8 in 1 to 63 bytes and satisfy the physical identifier rules below. A table can appear in several migrations owned by the same module. Reject competing owners before acquiring the release lease.

Both implementations consume the same [ledger cases](vectors/ledger.json). Each release references a set of immutable descriptors by fixture key. A null result means rejection. Sort releases by positive epoch milliseconds, then case-sensitive ASCII ID. Accept timestamps through 9007199254740991, validated module namespaces and exactly 64 lowercase hexadecimal checksum characters. Reject duplicate IDs in either input.

Compare committed rows in execution order with the start of the release, including owner, digest, the tables each row claims and its budget. Return only the uncommitted suffix. During execution, acquire a single exclusive lease, read the ledger, and verify one additional committed row after every operation. Stop on any error or discrepancy.

Quote one physical identifier at a time. Reject unrecognized drivers, empty names, surrounding ECMAScript whitespace, dots and ASCII control characters. Double embedded delimiter characters. MySQL and MariaDB use backticks. PostgreSQL and SQLite use double quotes.

## Checked execution

The release operator supplies the descriptors, reviewed inventory, independently measured staged inventory and a host. The checked runners (`runVerifiedMigrations` and `run_verified_migrations`) validate the whole plan and both inventories before requesting a lock. An invalid release or a changed import stops the call before any host interaction, including on an already applied release. The [input cases](vectors/inputs.json) exercise both standalone verification and checked execution.

With valid inputs, run the same validated plan under one exclusive lease. Read the actual journal inside the lease, including for empty or completed releases. Apply only the remaining suffix in the established order and verify each commit. Return only newly committed records. On failure release the lease and propagate the error. A later call repeats all checks. Keep the staged files immutable until the call finishes.

## Files used by a migration

Call the input check on the whole release before loading code, even when resuming an existing ledger. Each migration ID has exactly one reviewed file list and one independently measured list from the staged release. Each list names the entry whose lowercase SHA-256 matches the historical descriptor. It includes that file and every executable or data file the migration reads, directly or indirectly. The selected entry must match in both lists even when two files have equal bytes.

Compare relative paths and lowercase SHA-256 digests as unordered sets within each migration. Paths are case sensitive, slash separated, valid Unicode, with no normalization. Reject an empty segment, `.`, `..`, colon, backslash, ASCII controls, or a duplicate path. Reject extra or missing migrations or files. Different migrations can have separate release directories. The [examples](vectors/inputs.json) use a single hex digit repeated 64 times per file for readability.

The host captures the dependency list at build time and retains it with the reviewed release. At deployment, it enumerates the independent, immutable staged inputs and hashes the raw bytes. Only execute from that verified snapshot. The comparison cannot discover an import the host omits from both lists. A historic ledger cannot establish which imports were used in the past. Keep the ledger checksums unchanged.
