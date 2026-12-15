# Ever Modules

Independent NestJS host contracts and modules. Applications supply their own tenant, actor, authorization, configuration and transaction boundaries.

[Package catalogue](CATALOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Local verification

Use Node.js 26.15.0 or later and pnpm 12.29.0.

```sh
pnpm install --frozen-lockfile
pnpm check
```

This checks import boundaries, types, builds, tests, generated reports and both JavaScript entry points. Run `pnpm affected --base=<commit>` for a smaller development build. Run `pnpm build && pnpm reports` to update API reports after reviewing an intentional contract change.

Install only the packages needed by your application. The repository root cannot be published. Each package ships its own declarations for ESM and CommonJS with Apache-2.0 notices.
