# Developer tools and "Propose a fix"

**Developer tools** shows what a running app does. It is the same panel in Runtime (in the app's menu), Builder and the Agent (a button by the preview) and Game Studio (a pane beside the game's console). It is closed until somebody opens it, and nothing of a request is recorded while it is closed.

| Tab | What is there |
|---|---|
| Requests | The app's requests to its own backend, each with the time in the engine, its SQL, and the saves that belong to it |
| Databases | Whether each is saved, its tables, columns and indexes, and one `SELECT`, `PRAGMA` or `EXPLAIN` at a time, read only, with the query's plan |
| Console | What the app printed |
| App | What runs it: SoftN, ZIPP and XDB with their versions, and the engine of the page and of the backend. Its files, what it asked for and was given, and memory where the browser tells it |

It shows the app whose tab it is in, and its records end with that app. It keeps the last 200 requests, with at most 40 statements each. What cannot be measured is left out or said to be unknown, never shown as 0. Requests to other sites are not recorded. In Builder and the Agent, what one project printed is gone when another is opened.

A statement in **Databases** runs on a copy of the database, made for it and thrown away, with limits of its own: 10 million steps and 128 MB, which is enough to go through some hundred thousand rows once. One that asks for more (three tables with nothing to join them) is stopped and says so, and the app goes on. A database in the middle of a transaction, or larger than 128 MB, cannot be looked at.

**Save a report** writes a JSON file with the parts that were ticked, and names those parts in the file. Rows of a database are never a part. SQL is without its values, and where a statement failed without what is in double quotes too, unless it can only be the name of a table. In an address only plain words and short numbers are left. Mail addresses, long numbers, the query of an address, and everything after `password`, `pwd`, `passcode`, `token`, `secret`, `access_key` and the like are taken out of texts. An app may still print a person's name, or have it in an address (`/people/ada-lovelace`). At first only the versions are ticked.

The source is in `packages/@softn/container/src/diagnostics.ts` (what is recorded) and `packages/@softn/runtime-shell/src/` (`DeveloperPanel.tsx`, `developerReport.ts`, `appLog.ts`).

## Propose a fix (Agent)

In the Agent, a request that failed has **Propose a fix**. It is for apps with a backend.

1. A dialog lists what would be sent to the model the person has set up: the failed request, its error, what runs the app, and what the console says, each of which can be left out; and the app's source, which goes with it. Nothing is sent before **Ask for a fix**.
2. The model answers with a diagnosis, changes, and a test: requests, and what each must answer.
3. The test runs on a copy of the app without the changes, where it must fail, and on a copy with them, where it must pass. Each copy has its own new databases and saves nothing. If that does not work out, the model gets one more try with the result.
4. The person sees the diagnosis, how the test went and the difference in each file. **Apply this change** puts it in the project as one step that can be undone, with the test. **Discard it**, Escape, or a project that has changed meanwhile leave everything as it was.

A change to `permission.json`, to `permissions` or `connections` in `manifest.json`, to the app's tests or to the editor's own files is refused.

The source is in `apps/softn-studio/src/lib/fixProposal.ts` and `components/ai/FixDialog.tsx`.

## Tests an app carries

`tests/*.requests.json` are tests of an app's backend. Each is a list of requests in their order:

```json
{
  "name": "A customer is kept once",
  "steps": [
    { "method": "POST", "path": "/api/customers", "body": { "name": "Ada", "email": "ada@example.com" }, "expect": { "status": 201 } },
    { "method": "POST", "path": "/api/customers", "body": { "name": "Ada", "email": "ada@example.com" }, "expect": { "status": 409, "contains": ["already used"] } }
  ]
}
```

A body that is a text is sent as it is, anything else as JSON. `contains` and `excludes` are texts of the answer. Each file runs on databases made anew from the app's schema and migrations (`packages/@softn/runtime-shell/src/requestTests.ts`).
