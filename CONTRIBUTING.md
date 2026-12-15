# Contributing

Start from `develop`. Submit one package change per pull request. Describe the affected consumers, test commands, version impact and any migration steps. Sign the contributor agreement when requested.

1. Add a failing test that describes observable behavior. Keep examples synthetic.
2. Keep the package API in `src/index.ts`. Import another package only through its declared exports.
3. Update the version, changelog, README example and applicable specifications.
4. Run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm reports` and `pnpm check`. Review the generated files.
5. Explain any intentional change to runtime behavior or public types. Use a conventional commit subject.

Only release maintainers publish packages. Package versions are immutable. Never commit credentials or registry configuration containing a token.
