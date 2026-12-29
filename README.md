# Ever Modules

Independent NestJS and Rust host contracts and modules. Applications supply their own tenant, actor, authorization, configuration and transaction boundaries.

[Package catalogue](CATALOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Release inputs

The workspace accepts only exact versions of external primitives listed in [the release manifest](tools/release-inputs.mjs). To stage private dependencies, obtain the approved tarballs from an authorized registry reader and run `node tools/release-inputs.mjs <archive-directory>`. The helper checks each SHA-512 digest before writing under the ignored `.artifacts` directory. It never requests credentials or overwrites a different release. Keep registry settings and tarballs outside version control.

## Release gate

Package versions are immutable. The release plan marks a superseded package version and its matching crate version as `HELD`. Choose a fresh version for changed contents. Before an upload, `pnpm release:private` refuses exact versions already published or excluded in the checked-in snapshot. Omit `--publish` for a dry run. Verify availability directly against the private registry before publishing because the snapshot can lag behind it.

`node tools/release-gate.mjs` (or `pnpm release:gate`) compares, for every package and crate here, the version in its manifest, the release tag `<kit>-v<version>` together with the version the tagged source really carries, and the published versions recorded in [the registry snapshot](tools/release-registry.json). Each published version must have the tag that names it, each tag must name the version its own source carries, the version in a manifest must be tagged or published, and each package and its Rust twin must carry one version. It exits non-zero with one line per mismatch. A package whose releases are gated is one with a crate twin (`ever-<name>` or `ever-module-<name>`), a tag or a published version; a unit with none of those is unreleased, and that is a failure, not a note: a crate here is private by construction (`publish = false` in the workspace, inherited by every `crates/*/Cargo.toml` and asserted by `tools/catalog.mjs`), so its tag is its release record, and for a package the published version is. `--verbose` also prints the note `unreleased <unit> <version>: no publication and no tag names it` beside that failure. A version that was published and then superseded goes in the snapshot's `excluded` list, the same list the release receipts carry: it is named as a warning, because a version is never republished and a tag is never replaced.

CI runs the gate on every push and pull request, ahead of the job that stages the release inputs, with no credential and with the full tag history. `--registry <url>` replaces the snapshot with what the registry answers and needs `EVER_NPM_TOKEN`, so it runs only on a schedule or a manual dispatch. `--expect '@ever-co/money@0.1.1'` adds one published version by hand. Each publication names the repository and commit it was packed from: gate another repository with `--repo <path> --rev <rev>`, and resolve a sibling checkout with `--source <name>=<path>`. Live checks also query the pinned inputs and retain the recorded source commits and exclusions. `--write <file>` refreshes the snapshot only after the registry data, manifests, tags and lockfile agree.

Publishing stays a maintainer action: `pnpm release:private` is the only thing that uploads, and no job of this workflow publishes. `node tools/release-check.mjs` (or `pnpm release:check`) is the decision support for that action. It packs every package with `npm pack --dry-run` and every crate with `cargo package --no-verify --allow-dirty --list`, printing the archive each unit would ship with its file list and version, then prints what each release would still need: `WOULD TAG ever-money-v0.1.2`, `WOULD PUBLISH @ever-co/money 0.1.2 with pnpm release:private`, `HELD ever-money 0.1.2` because nothing goes to crates.io before the public launch, or `NOTHING @ever-co/money 0.1.1` when the tag and the release record already carry it. It writes no archive, uploads nothing and reads no credential. In CI it runs only on a manual dispatch, after the gate has asked the registry. The two jobs that may hold a credential (`registry-live`, `release-check`) run only when the repository defines `vars.REGISTRY_LIVE`, `vars.EVER_NPM_REGISTRY` and `secrets.EVER_NPM_READER_TOKEN`, which is a read-only token, and neither prints it.

### Compare pnpm archives with recorded versions

`NOTHING` describes the version and tag plan. A build or a resolved workspace dependency can change the archive at the same version. To check the bytes, run `pnpm build`, then run `pnpm pack --pack-destination <absolute-directory>` in each package directory using the same fresh output directory. Keep the default names such as `ever-co-example-0.1.0.tgz`.

From the repository root, run `node tools/release-check.mjs --verify-archives <absolute-directory>`. This mode reads the supplied files and the snapshot without running packers, looking up tags or contacting a registry. It compares each current npm version with its recorded SHA-256 or SHA-512 digest. It skips unrecorded and superseded versions and ignores crates. Relative paths resolve from `--repo` when supplied.

Exit code 1 means at least one required archive failed verification or no recorded version was eligible. Exit code 2 means the command or its inputs could not be loaded. A match only establishes equality for the supplied archive. Keep the build and its source revision together, investigate differences and never republish an occupied version.

## Local verification

Use Node.js 26.15.0 or later and pnpm 12.29.0. Stage the approved archives before the first install. In CI, a trusted runner must supply these files in `/opt/release-inputs`. Builds without the archives stop before installation. A new `git worktree` starts without the ignored `.artifacts` directory, so copy the staged tarballs in before its first install (`cp <main-checkout>/.artifacts/*.tgz <worktree>/.artifacts/`); otherwise `pnpm install --frozen-lockfile` stops with `ERR_PNPM_TARBALL_READ_LOCAL_TARBALL`.

Install Rust with rustup using the pinned toolchain. The catalogue reads locked Cargo metadata. Rust host crates live in `crates/`, use the `ever-module-` prefix and share behavioral examples with the corresponding TypeScript packages in `spec/`. Run the following before proposing a change.

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

```sh
pnpm install --frozen-lockfile
pnpm check
```

This checks import boundaries, types, builds, tests, generated reports and both JavaScript entry points. Run `pnpm affected --base=<commit>` for a smaller development build. Run `pnpm build && pnpm reports` to update API reports after reviewing an intentional contract change.

Install only the packages needed by your application. The repository root cannot be published. Each package ships its own declarations for ESM and CommonJS with Apache-2.0 notices.
