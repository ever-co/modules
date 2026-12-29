# Changelog

## 0.1.2

- Ship the worker authoring guide and setup and build prompts with the SDK.
- Check the installed version, topic links and runnable TypeScript examples in the package tests.

## 0.1.1

- List model classes and request chat completions from a worker’s private gateway binding.
- Return streaming answers as Fetch responses and expose tool calls as data.
- Report model refusals, spending limits and provider failures through `AppError`.

## 0.1.0

- Check worker configuration and verify request identities through the private gateway binding.
- Require explicit roles, wrap worker handlers and return typed errors with safe HTTP responses.
- Sign local test requests with a separate in-memory gateway from `@ever-co/app-sdk/testing`.
