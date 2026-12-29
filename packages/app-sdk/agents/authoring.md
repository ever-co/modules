<!-- @ever-co/app-sdk 0.1.2 -->
# Working on a worker app

Read the app’s `AGENTS.md`, README and `.works/works.yml`. Check the installed SDK version in its `package.json` against this guide’s first line. After upgrading, reopen this file in the installed package. If the versions disagree, stop and report both versions. Leave the app’s own instructions in place.

## Choose a task

- Use the [build prompt](build.md) to make a local preview.
- Use the [setup prompt](setup.md) for a first gateway and app.
- Check [identity and roles](identity.md) before adding a route.
- Review [needs and migrations](data.md) before changing stored data.
- Explain [tools and their purpose](tools.md) before exposing an action.
- Check [services and limits](services.md) before adding a model call.
- Read [desktop abilities](desktop.md) before using a native feature.
- Exercise [test people](testing.md) and complete the [security review](security.md).
- Follow [human approvals and blocker reports](approval.md) when a decision or capability is missing.

## Five rules for the project

Keep `AGENTS.md` within 150 lines. Name the app, its actual build and test commands, and where this installed guidance lives. Include these rules.

1. Verify signed identity and roles in the worker.
2. Ask before adding or widening any right.
3. Keep the previous release compatible with migrations.
4. Keep secrets out of source, browser files, logs and packages.
5. Test allowed and denied behavior and report failures.

Run `ever one app check` and `ever one app guide check` from the project root. Keep project links local and valid. For projects without this SDK, the CLI can save its own guide with `ever one app guide write`.
