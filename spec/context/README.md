# Authenticated execution context

The host supplies a new value for every request or job, derived from verified identity and policy. A context cannot be constructed from a tenant header alone. There is no global fallback.

The JSON value carries `tenantId`, optional `organizationId`, an `actor` with `id` and `kind`, an array of `permissions`, `locale` and `correlationId`. Only these fields survive validation. Omit an absent organization. Explicit null and empty identifiers are invalid. An organization-scoped operation must require an organization.

Identifiers and permission keys are nonempty strings. Do not silently trim or case-fold them. Reject leading or trailing ECMAScript whitespace and Unicode control characters anywhere. Deduplicate permission keys without reordering. Empty permissions grant nothing. Actor kinds are `user`, `service` and `system`. No kind grants access by itself.

Require a structurally valid locale and canonicalize its spelling and aliases. The [examples](vectors/context.json) define the tested compatibility set. Recheck aliases on locale data upgrades. Do not promise identical results for untested locale extensions.

A valid result is immutable and independent of later input mutations. Reject malformed JSON shapes at deserialization or construction. For well-typed input errors the reported field identifies the failure without including a value.
