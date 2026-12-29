# App tables and API

**App tables and API** writes a web app's own tables and the routes over them: SQLite in the app, and `GET`, `POST`, `PUT` and `DELETE` at `/api/<table>`. It is under **Add to the project** in Builder and in the Agent. (**FormLogic tables and API** beside it is for apps that run on FormLogic.)

It works on an app whose backend is JavaScript or TypeScript, and makes one for an app that has none.

## What it makes

A design has tables, their fields (text, whole number, number, yes or no; required; no two the same) and which table each row belongs to. From that it writes:

| File | What |
|---|---|
| The backend (`backend/api.js`, or the one the app has) | One section between `// <softn-api>` and `// </softn-api>` |
| `backend/migrations/<version>_api.sql` | From the tables that are there to the tables that are wanted |
| `tests/api-<table>.requests.json` | Requests with the answers they must get ([the format](DEVELOPER_TOOLS.md#tests-an-app-carries)) |
| `manifest.json` | The backend and the database, if they are new; the migration; and the design, in `builder.api` |

| Request | Answer |
|---|---|
| `GET /api/customers` | `{ "customers": [...], "next": null }`, 100 rows at a time; `?after=<next>` for more |
| `GET /api/customers/7` | The row, or 404 |
| `POST`, `PUT` | The row, or 422 for a value that is not right and 409 for one that is already used, with `field` |
| `DELETE` | 409 while something belongs to the row |

The database holds to the same rules: `NOT NULL`, unique indexes and foreign keys.

## Before it is in the app

**See what would change** tries the design on a copy first:

- The migration runs on a database made as the app makes its own, is taken back, and the layout must be what it was. Then one that breaks at its end must leave the database as it was.
- The app's tests run on a copy with the design in it, on the real engines: a duplicate, a missing field, a row that belongs to nothing, deleting a row that something belongs to.

It shows the files, the migration and the way back. **Put it in the app** stays off when anything failed, and refuses if the project changed meanwhile.

The way back is shown and not run by the app. To go back in an app that people have, make it the next migration. A dropped table comes back empty.

## Your own code

What is outside the section is never touched, and the app's own `handleRequest` or `fetch`, written above the section, goes on answering every route that is not one of the tables. If somebody wrote inside the section, the editor says so and asks before it writes it anew. It refuses a table or a route that the app has already by other means (a table in the schema, in another migration, or that the program makes itself), and an app that keeps its version in `PRAGMA user_version`.

## Not yet

Fields and links that are in the app cannot be changed or removed, only added; a whole table can be removed, and made again. PHP, Python and Rust backends are refused.

The source is in `packages/@softn/editor-shared/src/`: `apiDesign.ts` (what is written), `apiTrial.ts` (trying it), `ApiEditor.tsx`.
