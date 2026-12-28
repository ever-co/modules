# Changelog

## Unreleased

- Add a separate price reader with scoped batch lookups and support for joining a transaction. Hosts using the reader must map both price and cost read permissions.

## 0.1.0

- Add scoped publication reads, channel visibility, versioned product and variant changes and transactional outbox support.
- Support synchronous and asynchronous NestJS registration with injected rules and storage.
