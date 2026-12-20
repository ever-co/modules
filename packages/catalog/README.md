# @ever-co/catalog-nestjs

Read catalog publication state, evaluate channel visibility and apply versioned changes in a NestJS application. This first release covers product and variant publication. The host supplies the database mapping, identity, access policy, event identifiers, clock and publication rules.

## Register

Use NestJS 12 and a configured transaction host. Install `@ever-co/catalog-publication` in the application and pass its public functions through the rules port.

```ts
import { randomUUID } from 'node:crypto';
import { CatalogModule, type CatalogOptions } from '@ever-co/catalog-nestjs';
import { listingDecision, planPublications } from '@ever-co/catalog-publication';

export function publications({ access, host, store }: Pick<CatalogOptions, 'access' | 'host' | 'store'>) {
  return CatalogModule.forRoot({
    access, host, store, now: Date.now, eventId: randomUUID,
    rules: { listingDecision, planPublications },
  });
}
```

Import the returned module where you inject `CatalogService`. For asynchronous dependencies use `CatalogModule.forRootAsync({ imports, inject, useFactory })`. Each registration owns its options. The module registers no global providers, controllers, resolvers, entities or migrations.

## Use

```ts
const subject = { productId: 'item', variantId: 'size' };
const snapshot = await catalog.read(context, subject);
const result = await catalog.change(context, {
  subject, expectedRevision: snapshot.revision,
  changes: [{ channelId: 'web', status: 'ACTIVE' }],
});
const decision = await catalog.listing(context, subject, 'web');
```

A product command patches the named channels. A variant command replaces its full set. An empty variant command clears all restrictions. Always send the complete variant row set to the listing rules, including rows for other channels. Keep timestamps in integer epoch milliseconds. Zero and null have different meanings.

## Host contract

- Supply an authenticated execution context with both tenant and organization. Map `catalog.products.view`, `catalog.products.edit` and `catalog.enabled` to the host policy. The service requires affirmative permission and feature checks before opening a transaction.
- Implement `PublicationStore.load` for one complete, consistent product snapshot. Include the requested variant with its parent ID or return null if unavailable. Product reads require a null variant. Use `channel` to look up an exact channel in that scope. Listings and activation require an active channel.
- Use only the supplied unit of work. The opaque revision covers the entire aggregate, including variant membership and publication rows. In `commit`, atomically compare the expected revision, apply all upserts and removals, and return a fresh non-repeating revision. Return null if the comparison loses. Protect the channel and subject checks against concurrent changes in the same transaction. Never retry a conflict with a broader scope.
- The service enqueues one `catalog.publication-changed` event after a successful compare-and-set. The event, the revised state and the new revision commit together. The transaction host must discard all three on failure. Event delivery belongs to the host.
- A `CatalogError` exposes a stable `code`. Policy denial, missing subjects or channels, conflicting revisions and invalid host results are distinct. Primitive and persistence errors propagate to the caller. On conflict, reload and reconcile the requested change.

See the [publication contract](../../spec/catalog/README.md) for the transaction and isolation cases.
