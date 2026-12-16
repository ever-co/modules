# Host plugin registry

Each module owns a namespace, a set of unqualified physical table names, optional transport schema text, access declarations and migration descriptors. Inspect the complete graph before boot. Reject missing or duplicate dependencies, self references, cycles, duplicate namespaces and case-insensitive table collisions. Migration owners must match their namespace. Migration IDs are unique across the full database.

At each step choose the lexicographically first ready namespace, including newly ready modules. Order migration descriptors separately by timestamp and ASCII ID. The host chooses how to bind the implementations.

The [portable fixtures](vectors/registration.json) include every directed graph on three names without self references. An array index is a six-bit mask. From low to high the edges are a requires b, a requires c, b requires a, b requires c, c requires a and c requires b. Each expected permutation is the first lexicographic permutation satisfying every edge. A null result denotes a cycle.

Omitted fixture lists and schema text are empty. Use 64 zero digits as the synthetic descriptor checksum. Reversing the input must leave both the startup order and migration plan unchanged.
