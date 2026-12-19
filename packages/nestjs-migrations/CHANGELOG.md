# Changelog

## 0.1.0

Initial release. Deterministic migration plans, SQL identifiers and a locked release runner.
+
+- Every migration declares the tables it touches and the rows it may mutate: a descriptor is
+  refused when it names no table (`Migration <id> claims no table`) or declares no budget
+  (`Migration <id> declares no budget`), and a plan refuses one table claimed by two owners
+  (`tableOwners`). The ledger comparison checks both, so a committed row whose claim or budget
+  differs from the plan stops the release before anything is written.
