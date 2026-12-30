# App starter sources

[Field notes](web/README.md) is a standalone workspace. It uses the SDK's public exports and the gateway's local profile. No install or build step runs when someone creates an App.

For the ready-to-run copy use `ever one app new field-notes --template web` in the Linux x86-64 preview. It includes the source, built files, dependency notices and two pinned SDK archives.

## Reproduce the build

Copy `web/` outside this monorepo. Copy `vendor/` from the generated App into that working copy. These are unpublished development packages. Check their SHA-256 digests before using them.

| File | SHA-256 |
| --- | --- |
| `app-sdk-0.1.2.tgz` | `5b202862b6e32da0fc7212a4f83127fe98ed2af392624343ed2a26a4c95aeaf9` |
| `app-token-0.1.0.tgz` | `86c938137106ae947e6773cfd592900af171781f79f034be51524e01facce3da` |

Use the Node and pnpm versions in the standalone project. Follow its README to install without scripts, check, build and test. Verify the SDK archives against the locked SHA-512 entries as part of the frozen install. Keep keys, local profiles, data, caches, installed dependencies and generated output out of source commits. When the SDK changes, update the exact archives and lockfile, rebuild, and renew the pinned starter in One together.
