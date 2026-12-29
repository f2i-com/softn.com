# Apps that use each other

Experimental. An invoicing app can write invoices to the customers that another app keeps, without either app seeing the other's files or database. Runtime (`/web/`) does this for web apps with a backend. The editors' previews, desktop apps and FormLogic do not: there an app is told that nothing is connected.

[`examples/connected-apps`](../../examples/connected-apps/README.md) has four apps that do it.

## What an app says

An app **offers** a module, through its own backend:

```json
"connections": {
  "offers": [{
    "module": "customers",
    "version": "1.0",
    "read": { "path": "/api/customers", "fields": { "id": "INTEGER", "name": "TEXT", "email": "TEXT", "phone": "TEXT" } },
    "receive": { "path": "/api/activity", "fields": { "customer_id": "INTEGER", "what": "TEXT" } }
  }]
}
```

Another app says what it **uses** of it, and why:

```json
"connections": {
  "uses": [{
    "module": "customers", "version": "1.0",
    "read": ["id", "name", "email"], "send": ["customer_id", "what"],
    "why": "To write invoices to them."
  }]
}
```

- `version` is `major.minor`. A new minor version only adds. An app made for 1.2 works with 1.2 and every later 1.x, and with no 2.x.
- Types are `TEXT`, `INTEGER`, `REAL` and `BOOLEAN`. A value can also be `null`.
- `read` needs an `id`: rows are handed over in its order. The path is asked with `GET` and, for the rows after a page, `?after=<id>`. It answers with a list, or with an object that has the list in it and `next`, the id to go on after (null at the end). At most 500 rows at once.
- `receive` is sent to with `POST`, one JSON object at a time, of at most 100,000 characters.
- Each path has to be one its backend answers (`backend.routes`; by default `/api/` and `/ws`, and everything for a PHP app). One that is not makes the whole of `offers` unreadable, and the browser's console says why.
- `why` is shown as the app's own words, on one line of at most 200 characters.

The API that "App tables and API" writes in the editors (see [App tables and API](APP_APIS.md)) answers `GET` in this form.

## What an app calls

Through `backend.call` of `softn:backend`. [`shared/connect.js`](../../examples/connected-apps/shared/connect.js) wraps it.

| Action | Input | Answer |
|---|---|---|
| `connectionStatus` | `module` | `state` (`allowed`, `not-allowed`, `not-there`, `incompatible`), `app`, `why`, `waiting`, `refused` |
| `connectionAsk` | `module` | The same, after the person was asked |
| `connectionRead` | `module`, `after` | `rows`, `next` |
| `connectionSend` | `module`, `id`, `data` | `delivery` (`delivered`, `waiting`, `refused`), `why` |

What cannot be done answers `{ error, code }`, with one of the codes above, `unreachable`, or `wrong` for a call that is not right. What went wrong inside the other app is not for the one that asked: it is in the browser's console, for who writes the two.

## What the person allows

SoftN asks, over the app and outside its reach: which app uses which, the fields it reads and the fields it sends. If the app that asks can use the internet, the question says that what it reads can leave the device. **Allow** cannot be pressed for the first moment, and of two questions the second waits for the first.

Anybody can give an app the name of another. So the question says of each app that offers the module which version it is, whether it came from the directory, a link or a file, and when it was last opened. If there are several, all are listed and none is chosen beforehand. An app that offers another version is listed with what is wrong with it. The app that asked learns only that it was not allowed.

- A grant is for one app, one module of one other app, and those fields. An app that asks for one more field asks again.
- After "Not now" the app can ask again when the person presses something in it, not sooner than 6 seconds later. After three of them it can ask again when it is opened anew.
- **Connections** in an app's menu lists what it uses and who uses it, and takes either back. That works from the next call on. What waited to be sent is dropped.
- An update of the app that is used keeps the grant, if the person went on with their data. An update of the app that uses it asks again, and until then nothing is sent. Both are listed as one app under **Connections**, and are taken back as one.
- Removing either app removes the grant.

## What is handed over

The host asks the other app's backend and passes on the approved fields only. Anything else in the answer is left out. A field that is not what the module says it is, is an error and not passed on. The app that asks gets no path, header or status of the other's, and cannot choose one.

If the other app is open, in this tab or another, the running copy answers. Two copies with one database would save over each other. If it is not, its backend is started without its page, on its own databases in its own worker, and stopped again.

The browser's locks (`navigator.locks`, held over all tabs) see to it that a copy without a page and the person never have an app at the same time. The person comes first. When they open the app, the copy finishes the request it is at, saves, and is gone before the app starts. The same goes for removing the app, for copying its data and for importing it. A copy that is stuck keeps the person out for 5 seconds at most.

These answer only while they are open: an app that was changed in the runtime's editor, one that has a question for the person about what it may do, and every app where the page is not served securely (there are no locks there).

## What is sent arrives once

SoftN keeps what an app sends in a store of its own (IndexedDB `softn-connections`) until the other app has taken it **and the browser has saved that app's database**. Until then it is sent again: after 5 seconds, then after twice as long each time up to 5 minutes, when the network comes back, and when the app that sent it is opened again. It goes out in order, one at a time over all tabs. 200 can wait, and of those that were refused the latest 100 are kept.

A delivery is for the app it was made for. If the person then chooses another app for the module, what still waits is refused: it has the first app's own numbers in it.

An answer can get lost after the other app has saved. So the same delivery can come twice, always with the same id. **The app that receives it has to know an id it has had.** It is in the header `X-SoftN-Delivery`, as a mark of the app that sent it, a colon, and the id that app gave. The mark is the same for all versions of an app that a person went on with, so two apps that both count from 1 are told apart, and an update that sends something again is not. Making the whole of it a key is enough:

```js
db.execute('INSERT OR IGNORE INTO activity (delivery, app, customer_id, what) VALUES (?, ?, ?, ?)',
  [req.headers['x-softn-delivery'], app, customer_id, what]);
```

`X-SoftN-From` has the name of the app that sent it, percent-encoded. It is for showing and proves nothing.

An answer of 400 to 499 (not 408 or 429) means the other app does not want it. It is not sent again, and the app that sent it finds it under `refused`.

An app that saves something and then tells another of it can be closed between the two. The invoicing example keeps `told` with each invoice and sends those that are not, under the same id, when it starts.

## Where it is

| | |
|---|---|
| The contract | `packages/@softn/runtime-shell/src/connections.ts` |
| What an app calls, and sending again | `apps/softn-web/src/connections/broker.ts` |
| Finding and asking the other app | `provider.ts`, `answering.ts` there |
| One copy of an app at a time | `hold.ts` there |
| The question, and the list of what is allowed | `ConnectionDialog.tsx`, `useConnections.tsx` there |
| Tests | `packages/@softn/runtime-shell/test/connections.test.ts`, `connections.test.ts`, `connectionsHost.test.ts` and `connectionQuestion.test.tsx` in `apps/softn-web/test`, `e2e/tests/connections.spec.ts` |

Not done: classic `.ui` apps cannot use a module (they can offer one). An app's page in the directory does not say which modules it uses. Backup and restore of an app leave grants and waiting deliveries out.
