# Field notes

A shared notebook with a Solid page, a Hono worker and a private SQLite binding. This is a local development example. Use sample data.

## Open the example

Start `ever one dev` in this folder. Open the App link. The preview starts as Visitor, who cannot see saved notes. Open the separate test people link or run `ever one dev as Ana` from another terminal in this folder. Refresh the App tab, add the examples and edit one note. Switch to Ben and refresh. He can read the notes, but only Ana can edit. Stop the foreground preview with Ctrl+C.

One creates a SQLite file for this folder in your private profile. It applies the numbered files under `migrations/` in order. Preserve existing files and add a new file to create another table or index. Restart the preview after a schema change.

## Make a change

The generated starter includes the prebuilt page, worker and pinned SDK archives. To rebuild with Node 26.15.1 and pnpm 12.31.0, use these commands.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm test
pnpm build
ever one app check --local
ever one dev test --as Ana -- node tests/gateway.mjs Ana
ever one dev test --as Ben -- node tests/gateway.mjs Ben
ever one dev test --as Visitor -- node tests/gateway.mjs Visitor
```

Edit `src/page.tsx` and `src/ever-app.css` to change the page. Change `src/worker.ts` for the HTTP routes and authorization. Rebuild to refresh `public/` and `dist/`. The worker checks the gateway identity with `@ever-co/app-sdk`. The built-in admin role can edit and the user role can read. The health path is `/health`. [The OpenAPI file](openapi.yml) declares the read operation on `/api/notes`. Its signed description grants no agent access. Deployment needs a host with reviewed tool and database support.
