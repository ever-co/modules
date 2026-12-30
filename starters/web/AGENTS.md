# Working on this App

Read the [overview](README.md), [App document](.works/works.yml), [worker](src/worker.ts) and [tool definition](openapi.yml). Run `ever one app guide show` for the local SDK's instructions. After installing packages, check the installed SDK version against its guidance under `node_modules/@ever-co/app-sdk/agents/`.

Edit source and tests together. Preserve the role checks on the server. Keep migration history intact. Rebuild with the locked dependencies and run the test commands in the overview, including the read-only and visitor cases. Use sample data only.

Do not put a provider key, database file or publisher key in this folder. Ask the owner before changing permissions, connecting a service, signing, publishing or deploying.
