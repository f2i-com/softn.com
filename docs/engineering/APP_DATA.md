# What an app saves, and who gets it

An app's data belongs to one build of it: its identity is the digest of the bundle's bytes. An update is another identity and starts with nothing. This is how data gets from one identity to another, and how it is kept.

## Where it is

| Kept in | Key | What |
|---|---|---|
| `localStorage` | `xdb:<id>:<collection>` | The records of a classic app, and notes about them (`xdb:<id>::…`) |
| `localStorage` | `softn:<id>:<key>` | A classic app's own values |
| `localStorage` | `softn:<id>:v2:ls:<key>` | A web app's `localStorage` |
| IndexedDB `softn-container-sqlite` | `softn:<id>:v2:sqlite:<file>` | Each SQLite database: its bytes, revision, digest and schema version in one record |
| IndexedDB `softn-container-sqlite` | `softn:<id>:v2:php-overlay`, `rust-overlay`, `cookies` | Files a backend wrote, and its cookies |
| IndexedDB `softn-container` | per app | A web app's own IndexedDB |
| IndexedDB `softn-container-session` | per app | Where the app was, and its `sessionStorage` |

A browser without IndexedDB has the databases in `localStorage`, as text, under the same names.

"Saved" means that the storage's transaction has completed for the database that was asked about, with the changes that were asked about in it. `X-SoftN-Flush`, `flushDatabase()` and the notice in Runtime all answer by that.

The browser is asked for `strict` durability when a database is written: the transaction completes when the bytes are on the disk, not when they are with the operating system. The digest in the record is made in the page with `crypto.subtle`, just before it is written, so of several images that wait only the one that is written is digested. A page without `crypto.subtle` (one that is not served securely) leaves it to the worker, in JavaScript.

## When it is not as it was

An app holds the image it read or wrote last. Each save looks, in the transaction that writes, whether that is what the storage has still.

| What it finds | What happens |
|---|---|
| The image it holds, or one of its own from before | It saves |
| An image of another tab, one put back from a file, or none any more | It does not save (`revision-conflict`). The notice offers to keep this copy or to open the saved data |
| The browser did not give the saved data when the app was opened, twice | The app runs, says "What this app saved could not be read.", and saves nothing (`unreadable`) until it is opened again: what it began with is not what was there |
| A statement used up the engine's limits between two saves | The database goes on from its last save. A save that is asked for says that changes were lost (`changes-lost`), once somebody hears the answer: a save as the page is hidden, or a question about the state, does not use it up |
| A database the app removed could not be removed | A warning in the console. It is tried again at each save and as the app closes, unless another tab has saved it since, and a save of everything fails until it is gone. One the app makes in its place takes the place of the old one |

A browser that has IndexedDB and cannot open it at the moment is not one without it. Nothing is then written to `localStorage` instead, where the next start would not look. What an earlier SoftN put there for that reason is not merged back.

"Go back" after choosing between two copies of a database is a change the app that runs knows of, and is no conflict.

"Go back to the last save" breaks off what is being written and drops what waits, and the app starts again once nothing of it is on its way. A write the browser is already committing cannot be called back. When one gets there after all, the notice says so, and the app goes on with it saved.

An app that is closed ends an open transaction by undoing it, and saves what was committed before it. As a page is only hidden or its tab is closed there is no time to tell the two apart: a database with a transaction open is then not saved, and what was committed since its last save is lost with the tab.

## What PHP saves

A PHP string is bytes. ZIPP hands each byte to the page as one character, and through v0.0.67 it was stored like that: "é" went into the file as two characters. PHP read back what it had written, so an app saw nothing of it, but a download of the file, `length()`, `LIKE` and an app's page did, and text stored rightly by a seed or a migration came to PHP as bytes that are no UTF-8. `packages/@softn/container/src/php-text.ts` now turns one into the other on the way in and out. Bytes that are no text are stored as a blob.

A database saved the old way is put right the first time a PHP app opens it: once, in one transaction, on a copy that is checked with `PRAGMA integrity_check` before it is taken. The record then says `phpText: 'utf-8'` and is not looked at again. The app's triggers do not see it. When it cannot be done (two rows that must differ would no longer, or the name of a table or a default in it was written that way) the database is left as it is, PHP reads and writes it as before, and the console says why. An older SoftN that opens a database after this reads its accented letters wrongly.

The PHP and Rust hosts stored it the old way through v0.0.71, and now do as the browser does (`apps/softn-host-php/runtime/php-text.mjs`, `apps/softn-host-rust/src/php_text.rs`). There other programs use the same file, such as FormLogic writing a linked form's answers, and one accented name from them was enough to stop an app's `json_encode`.

A host puts an old database right the first time a request opens it, before the app's migrations, in one transaction on the file itself. What it found is kept beside the file, in `<database>.softn_text`: `utf-8` or `packed`, with the file's identity and its `PRAGMA schema_version`. SQLite's backup raises that number and another file has another identity, so a backup from before that is put back is looked through again. Deleting the `.softn_text` file has the same effect, and is safe. A database that cannot be put right, or not within ten seconds, is marked `packed`: PHP's statements reach it as they came, and its own text and everybody else's are told apart as they are read.

The names and values in a backend's `env`, and the member's details FormLogic hands over, reach PHP as UTF-8 too.

## Which database a name opens

`database-identity.ts` answers for the page and for the worker. A name, a file and a path a program was written with elsewhere all lead to one declaration, and a declaration has one key: the one its data is under already. Data is never moved. What v0.0.67 saved under a name is found by that name: `SAVED_BY_V0067` in the tests has each way to declare databases. Where the only database is declared to be `:memory:`, every name is a database of its own. SoftN v0.0.67 and older could save one database under two names; where both have something in them, both are kept, and the person chooses (`databaseVersions` on the container's handle; "Saved data" in Runtime). Choosing marks the copies and can be undone.

## Copying it to another build

`apps/softn-web/src/lib/carryData.ts` is the only way it is done. There are two policies.

| | `update` | `copy` |
|---|---|---|
| For | A newer version of the same app | A person's own copy, made in the editor |
| Records, values, databases, IndexedDB | All | All |
| Sync room, queue and its marks | Come along | Stay |
| Cookies, `sessionStorage`, the last address | Come along | Stay |
| Keys and files named as sign-ins (`token`, `api_key`, `sess_…`, `.env`) | Come along | Stay, and the person is told |
| Permissions | Asked again | Asked again |

A session or token inside an app's own database cannot be told from its other rows, and is copied with it.

The order, and what stops it:

1. The app is made to save, in this tab and in others (`runningApps.ts`). If it cannot, nothing is copied.
2. What there is is counted, and each database is held to its digest. A damaged one stops it.
3. A database of a newer schema than the version knows stops it.
4. The room left is held to what is needed. No copy of either app that answers another one without its page is up meanwhile (`apps/softn-web/src/connections/hold.ts`); removing an app and importing its data wait for that too.
5. A mark is written (`softn-web:carrying:<id>`), then the data, which is read back and compared.
6. The record of the build is saved last, and the mark goes.

If anything fails, or the person stops it, the destination is put back as it was. If the page goes in the middle, the mark is found when Runtime starts or before that build is opened, and what had arrived is cleared. The source is only read.

## Going back

The version an update went on from stays in the library with its data as it was then. "Go back to version X" is in the bar's menu, and on the card that says an app could not start, which is where a migration that fails leads. It opens that version with its own data. What was saved in the newer one stays with the newer one. The address in the directory leads to the newer version still, so it asks which of the two to open.

Not covered: an app that keeps one identity over its versions (a host with a prefix of its own, or an app edited in place) has no second copy to go back to. A failed migration there changes nothing that was saved, but the version before it has to be put back by whoever put the new one there.

## Tests

`apps/softn-web/test/carryData.test.ts` stops the copy at each write. `packages/@softn/container/test/sqlite-durability.test.ts` has the saving itself, and `php-text.test.ts` beside it what PHP writes. In real browsers: `database-durability`, `database-notice` and `app-versions` in `e2e/tests`.
