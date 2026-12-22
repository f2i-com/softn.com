//! What a call from the page reaches, made the way the page makes it: an IPC message naming a
//! command and its arguments. The page that draws a bundle holds the IPC, and it holds every
//! other app's data id as soon as it has read the installation records, so naming one is easy.

use softn_loader_lib::data_identity::{bundle_digest, DataIdentity, Step};
use softn_loader_lib::disk::Room;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::Manager;

const APP_A: &str = "bundle-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

/// The runtime's data folder for one test, removed when the test ends, passed or failed.
///
/// On Windows a SQLite file cannot be deleted while a handle to it is open, so this is removed
/// only after the database manager holding them is gone (see `Page`'s `Drop`). It used to be
/// removed while they were open: the removal failed, and every run left one folder per test
/// behind. A worker thread can still be letting a database go just after the manager does, so
/// the removal is tried again for a second, as in apps/softn-host-rust's test_dirs.rs.
struct DataFolder(PathBuf);

impl Drop for DataFolder {
    fn drop(&mut self) {
        let deadline = Instant::now() + Duration::from_secs(1);
        while fs::remove_dir_all(&self.0).is_err() && self.0.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(25));
        }
    }
}

/// Fields are dropped in the order they are declared, after `Drop::drop` below: the page and
/// the app, then the test's own handle on the database manager, and the folder the databases
/// are in after all of them.
struct Page {
    webview: tauri::WebviewWindow<MockRuntime>,
    app: tauri::App<MockRuntime>,
    manager: xdb::tauri::SharedDbManager,
    dir: DataFolder,
}

impl Drop for Page {
    fn drop(&mut self) {
        // Dropping the app does not drop its state. The mock runtime runs no event loop, so it
        // never reports the page's window destroyed, and the window and the app keep each other
        // alive until the process ends -- with them the database manager the app was given, and
        // every SQLite file it opened. So the manager is taken out of the state here, when the
        // test is over and nothing borrows it; the `manager` field is then its last handle.
        #[allow(deprecated)]
        drop(self.app.unmanage::<xdb::tauri::SharedDbManager>());
    }
}

impl Page {
    fn call(&self, cmd: &str, args: serde_json::Value) -> Result<serde_json::Value, serde_json::Value> {
        get_ipc_response(
            &self.webview,
            tauri::webview::InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: if cfg!(any(windows, target_os = "android")) { "http://tauri.localhost" } else { "tauri://localhost" }
                    .parse()
                    .unwrap(),
                body: tauri::ipc::InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|body| body.deserialize::<serde_json::Value>().unwrap())
    }

    fn notes_of(&self, app_id: &str) -> usize {
        self.manager.get_db(app_id).unwrap().lock().unwrap().get_collection("notes").unwrap().len()
    }

    /// The person opens a bundle (`file`, holding `bytes`), the page reads it and binds its own
    /// data. Returns its data id.
    fn open_own(&self, file: &str, bytes: &[u8]) -> String {
        let identity = self.app.state::<DataIdentity>();
        let path = self.dir.0.join(file);
        identity.bundle_chosen(&path);
        identity.bundle_read(&path, bytes);
        let digest = bundle_digest(bytes);
        assert!(matches!(identity.prepare_bind(&digest, &digest, None, None, true), Ok(Step::Settled(()))));
        digest
    }
}

/// A runtime whose data folder holds app A's notes, with the data commands the loader registers.
fn with_app_a_data(name: &str) -> Page {
    with_room(name, Room::default())
}

/// `with_app_a_data`, where an app has `room` for what it saves.
fn with_room(name: &str, room: Room) -> Page {
    let dir = std::env::temp_dir().join(format!("softn-loader-page-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let manager = Arc::new(xdb::tauri::DbManager::new(dir.clone()));
    manager
        .get_db(APP_A)
        .unwrap()
        .lock()
        .unwrap()
        .create_record("notes", serde_json::json!({ "text": "A's own note" }))
        .unwrap();
    let app = mock_builder()
        .manage(manager.clone())
        .manage(xdb::create_shared_network())
        .manage(DataIdentity::open(&dir))
        .manage(room)
        .invoke_handler(tauri::generate_handler![
            softn_loader_lib::scoped_xdb::get_collection,
            softn_loader_lib::scoped_xdb::get_collections,
            softn_loader_lib::scoped_xdb::clear_collection,
            softn_loader_lib::scoped_xdb::create_record,
            softn_loader_lib::scoped_xdb::update_record,
            softn_loader_lib::scoped_xdb::update_records,
            softn_loader_lib::scoped_xdb::delete_record,
            softn_loader_lib::scoped_xdb::remove_records,
            softn_loader_lib::scoped_xdb::upsert_record,
            softn_loader_lib::scoped_xdb::upsert_records,
            softn_loader_lib::scoped_xdb::import_records,
            softn_loader_lib::scoped_xdb::backup_database,
        ])
        .build(mock_context(noop_assets()))
        .unwrap();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    Page { webview, app, manager, dir: DataFolder(dir) }
}

/// App B is the app the person opened. Whatever runs in the page while B is open must not
/// read, change or delete what app A saved.
#[test]
fn a_page_call_naming_another_apps_data_does_not_reach_it() {
    let page = with_app_a_data("other-app");
    let b = page.open_own("b.softn", b"app B");
    let read = page.call("get_collection", serde_json::json!({ "appId": APP_A, "collection": "notes" }));
    let reached = read.as_ref().ok().and_then(|records| records.as_array()).map_or(0, |records| records.len());
    assert_eq!(reached, 0, "app B's page read app A's notes: {:?}", read);
    let _ = page.call("clear_collection", serde_json::json!({ "appId": APP_A, "collection": "notes" }));
    assert_eq!(page.notes_of(APP_A), 1, "app B's page deleted app A's notes");

    // Every other way in is refused the same way, and leaves A's data as it was.
    for (cmd, args) in [
        ("get_collections", serde_json::json!({ "appId": APP_A })),
        ("create_record", serde_json::json!({ "appId": APP_A, "payload": { "collection": "notes", "data": { "text": "planted" } } })),
        ("import_records", serde_json::json!({ "appId": APP_A, "batches": [{ "collection": "notes", "replace": true, "records": [] }] })),
        // No id at all is the shared default database, which is no bundle's.
        ("get_collections", serde_json::json!({})),
        ("create_record", serde_json::json!({ "payload": { "collection": "notes", "data": {} } })),
    ] {
        let outcome = page.call(cmd, args.clone());
        let refused = outcome.as_ref().err().and_then(|error| error.as_str()).is_some_and(|error| error.starts_with("Refused"));
        assert!(refused, "{} {} was answered: {:?}", cmd, args, outcome);
    }
    assert_eq!(page.notes_of(APP_A), 1);

    // B's own data works as before.
    page.call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "notes", "data": { "text": "B's note" } } }))
        .unwrap();
    let mine = page.call("get_collection", serde_json::json!({ "appId": b, "collection": "notes" })).unwrap();
    assert_eq!(mine.as_array().unwrap().len(), 1);
    assert_eq!(page.notes_of(APP_A), 1);
}

/// Opening another app ends the last one's reach: its calls are refused once the new app's
/// data is bound, instead of landing in the new app's data.
#[test]
fn the_app_open_before_is_refused_once_the_next_one_is_bound() {
    let page = with_app_a_data("next-app");
    let first = page.open_own("first.softn", b"first");
    page.call("create_record", serde_json::json!({ "appId": first, "payload": { "collection": "notes", "data": {} } }))
        .unwrap();
    let identity = page.app.state::<DataIdentity>();
    identity.bundle_chosen(&page.dir.0.join("second.softn"));
    // Chosen, not yet bound: the first app's last write still lands in its own data.
    page.call("create_record", serde_json::json!({ "appId": first, "payload": { "collection": "notes", "data": {} } }))
        .unwrap();
    let second = page.open_own("second.softn", b"second");
    assert!(page
        .call("create_record", serde_json::json!({ "appId": first, "payload": { "collection": "notes", "data": {} } }))
        .is_err());
    assert_eq!(page.notes_of(&first), 2);
    assert_eq!(page.notes_of(&second), 0);
}

/// A delete that names its collection deletes from that collection alone. Records are kept by
/// id across collections, and a removal heard in one collection (from a peer, or the sync
/// server) reached the record of another that had the id.
#[test]
fn a_delete_naming_a_collection_does_not_reach_another() {
    let page = with_app_a_data("delete-collection");
    let b = page.open_own("b.softn", b"app B");
    let kept = page
        .call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "private", "data": { "secret": 1 } } }))
        .unwrap();
    let id = kept["id"].as_str().unwrap().to_string();
    let private = |page: &Page| page.manager.get_db(&b).unwrap().lock().unwrap().get_collection("private").unwrap().len();

    let outcome = page.call("delete_record", serde_json::json!({ "appId": b, "id": id, "collection": "public" }));
    assert_eq!(outcome, Ok(serde_json::json!(false)));
    assert_eq!(private(&page), 1, "a delete in `public` removed a record of `private`");

    page.call("delete_record", serde_json::json!({ "appId": b, "id": id, "collection": "private" })).unwrap();
    assert_eq!(private(&page), 0);

    // A page from before names no collection, and deletes by id as it did.
    let other = page
        .call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "private", "data": {} } }))
        .unwrap();
    assert_eq!(page.call("delete_record", serde_json::json!({ "appId": b, "id": other["id"] })), Ok(serde_json::json!(true)));
    assert_eq!(private(&page), 0);
}

/// What the page removes for good (`hardDelete`, `db.prune`, `db.clearCollection`) leaves no
/// row of the record, live or deleted, in the data of the app open now, and reaches no other.
/// The page could only ask for a tombstone, which kept the record's data: loaded again at the
/// next start, and put back in a sync room by the page's peer sync.
#[test]
fn a_record_removed_for_good_leaves_nothing_and_only_in_the_app_open_now() {
    let page = with_app_a_data("remove-records");
    let b = page.open_own("b.softn", b"app B");
    let made = |collection: &str| {
        let record = page
            .call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": collection, "data": { "text": "secret" } } }))
            .unwrap();
        record["id"].as_str().unwrap().to_string()
    };
    let (gone, kept, private) = (made("notes"), made("notes"), made("private"));
    let refused = page
        .call("remove_records", serde_json::json!({ "appId": b, "collection": "notes", "ids": [gone, private] }))
        .unwrap();
    assert_eq!(refused, serde_json::json!([private]), "a record of another collection is left alone");
    let all = page
        .call("get_collection", serde_json::json!({ "appId": b, "collection": "notes", "includeDeleted": true }))
        .unwrap();
    let ids: Vec<&str> = all.as_array().unwrap().iter().map(|record| record["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec![kept.as_str()], "no tombstone is left of the removed one");
    assert!(page.manager.get_db(&b).unwrap().lock().unwrap().get_record(&private).is_ok());

    let a_note = page.manager.get_db(APP_A).unwrap().lock().unwrap().get_collection("notes").unwrap()[0].id.clone();
    let outcome = page.call("remove_records", serde_json::json!({ "appId": APP_A, "collection": "notes", "ids": [a_note] }));
    assert!(outcome.as_ref().err().and_then(|error| error.as_str()).is_some_and(|error| error.starts_with("Refused")), "{:?}", outcome);
    assert_eq!(page.notes_of(APP_A), 1);
}

/// What sync writes for one collection does not replace a record of another under the same
/// id: it moved that record into the collection it came in, data and all.
#[test]
fn a_write_for_one_collection_does_not_replace_another_collections_record() {
    let page = with_app_a_data("upsert-collection");
    let b = page.open_own("b.softn", b"app B");
    let kept = page
        .call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "private", "data": { "secret": 1 } } }))
        .unwrap();
    let planted = serde_json::json!({
        "id": kept["id"], "collection": "public", "data": { "planted": true },
        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2099-01-01T00:00:00Z", "deleted": false
    });
    assert!(page.call("upsert_record", serde_json::json!({ "appId": b, "record": planted })).is_err());
    let record = page.manager.get_db(&b).unwrap().lock().unwrap().get_record(kept["id"].as_str().unwrap()).unwrap();
    assert_eq!((record.collection.as_str(), &record.data), ("private", &serde_json::json!({ "secret": 1 })));
}

/// What the page's peer sync brings in from a room is written in one call, for the app open
/// now alone, and not over a record another collection holds. One call a record rewrote the
/// collection's whole document each time.
#[test]
fn records_from_sync_are_written_at_once_for_the_app_open_now() {
    let page = with_app_a_data("upsert-many");
    let b = page.open_own("b.softn", b"app B");
    let kept = page
        .call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "private", "data": { "secret": 1 } } }))
        .unwrap();
    let kept_id = kept["id"].as_str().unwrap().to_string();
    let record = |id: &str| {
        serde_json::json!({
            "id": id, "collection": "notes", "data": { "from": "a peer" },
            "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z", "deleted": false
        })
    };
    let refused = page
        .call("upsert_records", serde_json::json!({ "appId": b, "records": [record("r1"), record(&kept_id), record("r2")] }))
        .unwrap();
    assert_eq!(refused, serde_json::json!([kept_id]));
    assert_eq!(page.notes_of(&b), 2);
    let private = page.manager.get_db(&b).unwrap().lock().unwrap().get_record(&kept_id).unwrap();
    assert_eq!((private.collection.as_str(), &private.data), ("private", &serde_json::json!({ "secret": 1 })));

    let outcome = page.call("upsert_records", serde_json::json!({ "appId": APP_A, "records": [record("r3")] }));
    assert!(outcome.as_ref().err().and_then(|error| error.as_str()).is_some_and(|error| error.starts_with("Refused")), "{:?}", outcome);
    assert_eq!(page.notes_of(APP_A), 1);
}

/// An ISO time `ahead_ms` from now, written as the page writes one, never on a whole second.
fn page_stamp(ahead_ms: u64) -> String {
    let mut ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 + ahead_ms;
    if ms % 1000 == 0 {
        ms += 1;
    }
    let (secs, millis) = (ms / 1000, ms % 1000);
    let (days, rem) = ((secs / 86_400) as i64, secs % 86_400);
    // The civil date of a day count (Howard Hinnant's days_from_civil, inverted).
    let z = days + 719_468;
    let (era, doe) = (z.div_euclid(146_097), z.rem_euclid(146_097));
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", year, month, day, rem / 3600, rem % 3600 / 60, rem % 60, millis)
}

/// The page stamps an edit after the copy it edits, a sync room's copy included, which only
/// the page knows of. The stamp this side gave the edit, its own clock's, replaced the page's,
/// and the edit lost to the room's copy on every peer.
#[test]
fn an_edit_from_the_page_keeps_the_stamp_the_page_gave_it() {
    let page = with_app_a_data("stamps");
    let b = page.open_own("b.softn", b"app B");
    let note = page
        .call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "notes", "data": { "text": "first" } } }))
        .unwrap();
    let id = note["id"].as_str().unwrap().to_string();
    // The stamp, to the millisecond; this side writes the same time with its own offset.
    let to_the_ms = |stamp: &str| stamp[..23].to_string();

    let ahead = page_stamp(3 * 60 * 60 * 1000);
    let edited = page
        .call("update_record", serde_json::json!({ "appId": b, "payload": { "id": id, "data": { "text": "mine" }, "updated_at": ahead } }))
        .unwrap();
    assert_eq!(to_the_ms(edited["updated_at"].as_str().unwrap()), to_the_ms(&ahead));

    let later = page_stamp(4 * 60 * 60 * 1000);
    page.call("delete_record", serde_json::json!({ "appId": b, "id": id, "collection": "notes", "updatedAt": later })).unwrap();
    let gone = page.manager.get_db(&b).unwrap().lock().unwrap().get_record(&id).unwrap();
    assert!(gone.deleted);
    assert_eq!(to_the_ms(&gone.updated_at), to_the_ms(&later));
}

/// A record of `notes` as sync and an import bring it.
fn note(id: &str, text: &str) -> serde_json::Value {
    serde_json::json!({
        "id": id, "collection": "notes", "data": { "text": text },
        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2099-01-01T00:00:00Z", "deleted": false
    })
}

/// An app that has saved as much as one may keep adds nothing more, by any command. It could
/// fill the disk every app's data is on. What it has it can read, shorten and remove, and then
/// save again.
#[test]
fn an_app_at_its_limit_saves_no_more_until_it_makes_room() {
    let page = with_room("app-limit", Room { app_limit: 1024 * 1024, floor: 0, small: 0 });
    let b = page.open_own("b.softn", b"app B");
    let long = |bytes: usize| "x".repeat(bytes);
    let create = |text: String| page.call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "notes", "data": { "text": text } } }));
    let id = create(long(700_000)).expect("there is room for the first")["id"].as_str().unwrap().to_string();

    let grown = serde_json::json!({ "id": id, "data": { "text": long(1_050_000) } });
    for (cmd, args) in [
        ("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "notes", "data": { "text": long(400_000) } } })),
        ("update_record", serde_json::json!({ "appId": b, "payload": grown })),
        ("update_record", serde_json::json!({ "appId": b, "payload": { "id": id, "data": { "more": long(400_000) } } })),
        ("update_records", serde_json::json!({ "appId": b, "updates": [grown] })),
        ("upsert_record", serde_json::json!({ "appId": b, "record": note("r1", &long(400_000)) })),
        ("upsert_records", serde_json::json!({ "appId": b, "records": [note("r1", &long(200_000)), note("r2", &long(200_000))] })),
        ("import_records", serde_json::json!({ "appId": b, "batches": [{ "collection": "notes", "records": [note("r1", &long(400_000))] }] })),
    ] {
        let outcome = page.call(cmd, args);
        let refused = outcome.as_ref().err().and_then(|error| error.as_str()).is_some_and(|error| error.starts_with("one app may keep 1 MB"));
        assert!(refused, "{} was answered: {:.200}", cmd, format!("{:?}", outcome));
    }
    assert_eq!(page.notes_of(&b), 1);

    // A little longer, as long as it was then, and shorter: what it was does not count beside it.
    for length in [720_000, 720_000, 690_000] {
        page.call("update_record", serde_json::json!({ "appId": b, "payload": { "id": id, "data": { "text": long(length) } } })).unwrap();
        page.call("update_records", serde_json::json!({ "appId": b, "updates": [{ "id": id, "data": { "text": long(length) } }] })).unwrap();
        page.call("upsert_record", serde_json::json!({ "appId": b, "record": note(&id, &long(length)) })).unwrap();
    }
    page.call("delete_record", serde_json::json!({ "appId": b, "id": id, "collection": "notes" })).unwrap();
    page.call("remove_records", serde_json::json!({ "appId": b, "collection": "notes", "ids": [id] })).unwrap();
    create(long(700_000)).expect("what was removed made room");
}

/// What a refusal of `require_room` begins with, where the limit is 1 MB.
fn is_over_1_mb(outcome: &Result<serde_json::Value, serde_json::Value>) -> bool {
    outcome.as_ref().err().and_then(|error| error.as_str()).is_some_and(|error| error.starts_with("one app may keep 1 MB"))
}

/// A record takes room with all it is kept with, not with its data alone. Its dates and its
/// collection's name are the page's to give too, and were not weighed: an app at its limit
/// replaced a tiny note by the same note with a creation date of 20 MB as often as it liked,
/// and each was saved.
#[test]
fn a_record_is_weighed_with_its_id_its_dates_and_its_collection() {
    let page = with_room("whole-record", Room { app_limit: 1024 * 1024, floor: 0, small: 0 });
    let b = page.open_own("b.softn", b"app B");
    page.call("upsert_record", serde_json::json!({ "appId": b, "record": note("tiny", "") })).unwrap();
    let with = |id: &str, field: &str, value: String| {
        let mut record = note(id, "");
        record[field] = value.into();
        record
    };
    // The store's indexes keep each of them once or twice more, except the date of the last write.
    let used = || page.manager.get_db(&b).unwrap().lock().unwrap().used_bytes().unwrap();
    for (field, copies) in [("created_at", 2), ("updated_at", 1), ("collection", 3), ("id", 2)] {
        let of = |bytes: usize| with("tiny", field, "x".repeat(bytes / copies));
        for _ in 0..2 {
            let outcome = page.call("upsert_record", serde_json::json!({ "appId": b, "record": of(1_100_000) }));
            assert!(is_over_1_mb(&outcome), "{} was answered: {:.200}", field, format!("{:?}", outcome));
        }
        // As much as fits is saved, and is what was reckoned with.
        if field != "collection" {
            page.call("upsert_record", serde_json::json!({ "appId": b, "record": of(900_000) })).unwrap();
            assert!((900_000..1024 * 1024).contains(&used()), "{}: {} bytes are kept", field, used());
        }
        page.call("clear_collection", serde_json::json!({ "appId": b, "collection": "notes" })).unwrap();
        page.call("upsert_record", serde_json::json!({ "appId": b, "record": note("tiny", "") })).unwrap();
    }
    let long = "x".repeat(400_000);
    for (cmd, args) in [
        ("upsert_records", serde_json::json!({ "appId": b, "records": [note("r1", ""), with("r2", "created_at", "x".repeat(600_000))] })),
        ("create_record", serde_json::json!({ "appId": b, "payload": { "collection": long, "data": {} } })),
        ("import_records", serde_json::json!({ "appId": b, "batches": [{ "collection": long, "records": [with("r1", "collection", long.clone())] }] })),
    ] {
        let outcome = page.call(cmd, args);
        assert!(is_over_1_mb(&outcome), "{} was answered: {:.200}", cmd, format!("{:?}", outcome));
    }
    assert_eq!(page.notes_of(&b), 1);
}

/// An update is weighed by what the record becomes. Each of a call's changes was held against
/// the record as it stood before all of them, so together they made it many times as large,
/// and a field's name was counted as shorter than it is kept.
#[test]
fn an_update_is_weighed_by_what_it_makes_of_the_record() {
    let page = with_room("merged-record", Room { app_limit: 1024 * 1024, floor: 0, small: 0 });
    let b = page.open_own("b.softn", b"app B");
    let long = |bytes: usize| "x".repeat(bytes);
    let field = |n: usize| format!("f{n}");
    let eight: serde_json::Map<_, _> = (0..8).map(|n| (field(n), long(100_000).into())).collect();
    let made = page
        .call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "notes", "data": eight } }))
        .unwrap();
    let id = made["id"].as_str().unwrap().to_string();
    let size = || page.manager.get_db(&b).unwrap().lock().unwrap().get_record(&id).unwrap().data.to_string().len();

    // Each one field as large as all that are still to come, and those emptied.
    let steps: Vec<serde_json::Value> = (0..8)
        .map(|n| {
            let mut data: serde_json::Map<_, _> = (n + 1..8).map(|later| (field(later), "".into())).collect();
            data.insert(field(n), long(100_000 * (8 - n)).into());
            serde_json::json!({ "id": id, "data": data })
        })
        .collect();
    let outcome = page.call("update_records", serde_json::json!({ "appId": b, "updates": steps }));
    assert!(is_over_1_mb(&outcome), "{:.200}, and the record is {} bytes", format!("{:?}", outcome), size());

    // JSON writes this name with six bytes for each of its characters.
    let emptied: serde_json::Map<_, _> = (0..2).map(|n| (field(n), "".into())).collect();
    let mut named = emptied.clone();
    named.insert("\u{1}".repeat(190_000), "".into());
    let outcome = page.call("update_record", serde_json::json!({ "appId": b, "payload": { "id": id, "data": named } }));
    assert!(is_over_1_mb(&outcome), "{:.200}, and the record is {} bytes", format!("{:?}", outcome), size());
    assert!(size() < 810_000);

    // A field that is taken out makes room for another in the same change.
    let update = serde_json::json!({ "id": id, "data": { "new": long(280_000) }, "remove": [field(0), field(1), field(2)] });
    page.call("update_record", serde_json::json!({ "appId": b, "payload": update })).expect("it is smaller than before");
    assert!(size() < 790_000);
}

/// An app may put its own backup back, and take a smaller one for what it has: an import that
/// replaces a collection is weighed against what that collection held. It was added to it, so
/// an app over half its limit could not. What was replaced leaves no data behind, or each such
/// import would add its own.
#[test]
fn an_import_that_replaces_a_collection_takes_its_room() {
    let page = with_room("replacing-import", Room { app_limit: 1024 * 1024, floor: 0, small: 0 });
    let b = page.open_own("b.softn", b"app B");
    let long = |bytes: usize| "x".repeat(bytes);
    let import = |replace: bool, records: serde_json::Value| {
        page.call("import_records", serde_json::json!({ "appId": b, "batches": [{ "collection": "notes", "replace": replace, "records": records }] }))
    };
    let live = || {
        let mut ids: Vec<String> = page.manager.get_db(&b).unwrap().lock().unwrap().get_collection("notes").unwrap().into_iter().map(|r| r.id).collect();
        ids.sort();
        ids
    };
    let used = || page.manager.get_db(&b).unwrap().lock().unwrap().used_bytes().unwrap();
    page.call("upsert_record", serde_json::json!({ "appId": b, "record": note("first", &long(900_000)) })).unwrap();

    // Its own backup, and then others as large, one after another.
    import(true, serde_json::json!([note("first", &long(900_000))])).expect("the app's own backup");
    for n in 0..4 {
        import(true, serde_json::json!([note(&format!("r{n}"), &long(900_000))])).expect("one as large as what it replaces");
        assert_eq!(live(), [format!("r{n}")]);
        assert!(used() < 1024 * 1024, "{} bytes are kept", used());
    }
    import(true, serde_json::json!([note("small", &long(200_000))])).expect("a smaller one");
    assert_eq!(live(), ["small"]);
    assert!(used() < 300_000, "{} bytes are kept", used());

    // One that does not replace adds, and one too large is refused, with what it would come to.
    import(false, serde_json::json!([note("more", &long(700_000))])).expect("there is room again");
    let outcome = import(false, serde_json::json!([note("again", &long(200_000))]));
    assert!(is_over_1_mb(&outcome), "{:?}", outcome);
    let outcome = import(true, serde_json::json!([note("large", &long(1_100_000))]));
    assert_eq!(outcome, Err("one app may keep 1 MB, and with this it would keep 2 MB".into()));
    assert_eq!(live(), ["more", "small"]);
}

/// A version of SoftN that kept a second copy of every collection beside its records left it in
/// the app's file. It was counted as the app's, so on a nearly full disk an app that keeps
/// little could add nothing, and the copies go only with a first write.
#[test]
fn what_an_older_version_kept_beside_the_records_is_not_the_apps() {
    let page = with_room("old-documents", Room { app_limit: u64::MAX, floor: u64::MAX, small: 1024 * 1024 });
    let b = page.open_own("b.softn", b"app B");
    let path = page.manager.get_app_path(&b);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    {
        let mut db = xdb::XdbDatabase::open(path).unwrap();
        db.create_record("notes", serde_json::json!({ "text": "x".repeat(700_000) })).unwrap();
    }
    page.call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "other", "data": { "text": "a new note" } } }))
        .expect("the app keeps less than 1 MB");
    assert_eq!(page.notes_of(&b), 1);
}

/// On a disk that is nearly full an app that keeps little still saves; one that keeps much
/// does not.
#[test]
fn a_nearly_full_disk_takes_small_apps_only() {
    let page = with_room("disk-floor", Room { app_limit: u64::MAX, floor: u64::MAX, small: 1024 * 1024 });
    let b = page.open_own("b.softn", b"app B");
    let create = |bytes: usize| {
        page.call("create_record", serde_json::json!({ "appId": b, "payload": { "collection": "notes", "data": { "text": "x".repeat(bytes) } } }))
    };
    create(1000).expect("a note is saved");
    let refusal = create(1_100_000).unwrap_err();
    assert!(refusal.as_str().is_some_and(|error| error.starts_with("the disk has ")), "{:?}", refusal);
    create(1000).expect("a note is saved");
}

/// A snapshot is taken only of the data of the app open now.
#[test]
fn a_backup_is_only_of_the_app_open_now() {
    let page = with_app_a_data("backup");
    let b = page.open_own("b.softn", b"app B");
    assert!(page.call("backup_database", serde_json::json!({ "appId": APP_A })).is_err());
    let a_folder = page.manager.get_app_path(APP_A).parent().unwrap().to_path_buf();
    let snapshots = |folder: &Path| {
        fs::read_dir(folder)
            .map(|entries| entries.filter_map(|e| e.ok()).filter(|e| e.file_name().to_string_lossy().starts_with("pre-upgrade-")).count())
            .unwrap_or(0)
    };
    assert_eq!(snapshots(&a_folder), 0);
    let written = page.call("backup_database", serde_json::json!({ "appId": b })).unwrap();
    let backup_name = written.as_str().unwrap();
    assert!(backup_name.starts_with("pre-upgrade-") && backup_name.ends_with(".sqlite"), "{}", backup_name);
    assert!(!backup_name.contains('/') && !backup_name.contains('\\'), "backup name leaked a directory path: {}", backup_name);
    let b_path = page.manager.get_app_path(&b);
    let b_folder = b_path.parent().unwrap();
    assert!(b_folder.join(backup_name).exists());
}
