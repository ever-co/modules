# Scoped scalar list queries

A list read takes an authenticated context, a resource and raw parameters. Parse the request through the shared query grammar. Accept only trusted scalar properties. Require an organization for organization-scoped reads. Apply the tenant and any required organization to every branch, including cursor alternatives. Preserve multiple conditions on the same column.

Keep the scheme portable by declining relation paths, expansions, soft-deleted reads, search, case-insensitive patterns and containment. A resource-specific extension must handle them explicitly. Reject empty groups, unbound dynamic columns, unresolved aliases and non-scalar operands. The driver receives only typed values. The expanded form is bounded by the query disjunction limit and a conservative budget of 900 comparison values including two scope slots per branch.

Use one-based pages. Append an ascending id tie breaker when absent. A cursor resumes a single id order or one stable non-null key with an optional final id. Honor both directions independently. For a previous page, reverse both the comparisons and database order, then reverse the returned rows. Disallow cursors for longer orders and dynamic keys. Cursor fingerprints use the public sort before adding an implicit id. Cursors carry row positions only. The host always supplies the authenticated scope.

## Conformance

Load [the vectors](vectors/scalar.json) into the same six-row table in three scopes. Reuse row ids in another organization and another tenant. The default order is id ascending. For cursor cases encode the supplied value and id with the requested sort. Use the resulting token in `page.after` or `page.before`. Check the ordered identifiers and selected fields. Raw results must carry the exact authenticated scope and respect the page limit. Responses omit internal keys and any property outside the selection.
