# Changelog

## 0.2.0

Add the scope ladder: a mapping may declare the rungs its rows sit at, `global` becomes a binding level, a declared absence travels as `SCOPE_ABSENT` instead of a sentinel value, and `reassign` is the one permissioned operation that moves a row upward. `createScopedRepository` keeps its two-argument form: a call that passes no `spec` gets `defaultScopeSpec(level)`, which is today's declaration. The `PersistenceAdapter` seam is unchanged; the rung adapter seam is a second interface.

## 0.1.0

Initial release. Scope every equality branch and write to an authenticated tenant or organization.
