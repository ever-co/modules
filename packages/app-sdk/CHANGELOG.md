# Changelog

## 0.1.0

- Check worker configuration and verify request identities through the private gateway binding.
- Require explicit roles, wrap worker handlers and return typed errors with safe HTTP responses.
- Sign local test requests with a separate in-memory gateway from `@ever-co/app-sdk/testing`.
