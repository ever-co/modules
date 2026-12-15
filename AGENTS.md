# Engineering rules

- Give each library one purpose, its own version, public API, example, tests and changelog.
- Keep business logic in primitives. Host state enters through options and injection tokens. No global mutable request state. Scope every operation explicitly and reject missing scope. Keep HTTP and GraphQL entry points optional.
- Declare each dependency and use only public package exports. Keep the graph acyclic.
- Never include credentials, tenant data, private notes or comparisons in a source file, test, public document or commit.
- Run `pnpm check` before proposing a change. Inspect generated API changes and the package tarball. Breaking changes require an upgrade note.
- Never publish to a public registry from this workspace.
