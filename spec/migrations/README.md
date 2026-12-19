# Migration plans

Both implementations consume the same [ledger cases](vectors/ledger.json). Each release references a set of immutable descriptors by fixture key. A null result means rejection. Sort releases by positive epoch milliseconds, then case-sensitive ASCII ID. Accept timestamps through 9007199254740991, validated module namespaces and exactly 64 lowercase hexadecimal checksum characters. Reject duplicate IDs in either input.

Compare committed rows in execution order with the start of the release, including owner, digest, the tables each row claims and its budget. Return only the uncommitted suffix. During execution, acquire a single exclusive lease, read the ledger, and verify one additional committed row after every operation. Stop on any error or discrepancy.

Quote one physical identifier at a time. Reject unrecognized drivers, empty names, surrounding ECMAScript whitespace, dots and ASCII control characters. Double embedded delimiter characters. MySQL and MariaDB use backticks. PostgreSQL and SQLite use double quotes.
