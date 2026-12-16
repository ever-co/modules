# Ever Modules

Independent NestJS host contracts and modules. Applications supply their own tenant, actor, authorization, configuration and transaction boundaries.

[Package catalogue](CATALOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Release inputs

The workspace accepts only exact versions of external primitives listed in [the release manifest](tools/release-inputs.mjs). To stage private dependencies, obtain the approved tarballs from an authorized registry reader and run `node tools/release-inputs.mjs <archive-directory>`. The helper checks each SHA-512 digest before writing under the ignored `.artifacts` directory. It never requests credentials or overwrites a different release. Keep registry settings and tarballs outside version control.

## Local verification

Use Node.js 26.15.0 or later and pnpm 12.29.0. Stage the approved archives before the first install. In CI, a trusted runner must supply these files in `/opt/release-inputs`. Builds without the archives stop before installation.

```sh
pnpm install --frozen-lockfile
pnpm check
```

This checks import boundaries, types, builds, tests, generated reports and both JavaScript entry points. Run `pnpm affected --base=<commit>` for a smaller development build. Run `pnpm build && pnpm reports` to update API reports after reviewing an intentional contract change.

Install only the packages needed by your application. The repository root cannot be published. Each package ships its own declarations for ESM and CommonJS with Apache-2.0 notices.
