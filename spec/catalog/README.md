# Catalog publication contract

The caller supplies an authenticated execution context. For a product subject the store returns one product and a null variant. For a variant subject it returns that same product and the exact variant, including all of its channel restrictions. Tenant, organization, product ID, variant ID and parent ID must all match the request. The publication reader must apply scope before materializing any rows.

## Commands

1. Copy the subject, expected revision and changes before awaiting policy checks. Refuse extra fields, accessors and sparse change lists. Require edit permission and the catalog feature.
2. Load a consistent scoped snapshot in the transaction. Reject a stale revision. Pass the original rows and changes to the publication primitive with patch mode for products and replace mode for variants.
3. Check that the plan covers precisely the submitted channels in order. A product patch removes no rows. A variant replacement removes every omitted channel in previous row order. Resolve every upsert in scope before writing. Activation requires an active channel.
4. Compare the aggregate revision and persist the full plan in the current transaction. Concurrent attempts based on one revision may commit at most once. A failed comparison emits no event.
5. Enqueue one version 1 event containing the subject, new revision, upserts and removed channels. Use the same timestamp as the plan and the authenticated scope and correlation identifier. Propagate outbox errors to abort the transaction.

## Reads

Read and listing require view permission and the catalog feature. A disabled or foreign channel cannot be listed. Pass the complete product and variant row sets and product lifecycle flags to the listing primitive. Do not filter the variant list to the requested channel before evaluating inheritance.

The [tests](../../packages/catalog/test/publications.test.cjs) cover transaction boundaries, races, isolated Nest registrations, forged input, wrong parents, channel ownership and invalid plans. The store owns persistence and the host owns mapping between application privileges and manifest keys.

The [service vectors](vectors/service.json) run in both the [NestJS package](../../packages/catalog/README.md) and the [Rust crate](../../crates/catalog/README.md). They supply the same planner outputs, transaction overrides and expected event envelopes. Product patches omit `variantId`. Supplying `null` is invalid. The host generates a fresh opaque revision and stages the version 1 event before committing. An outbox error aborts the change. A cancelled operation must leave no staged writes visible.
