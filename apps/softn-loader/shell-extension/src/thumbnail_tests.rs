//! The icon a thumbnail draws, found the way the shell asks for it.

use std::time::{Duration, Instant};

use crate::test_zip::{stored, zip, zip_with};
use crate::SoftNThumbnailProvider;

fn icon(data: &[u8]) -> Option<Vec<u8>> {
    SoftNThumbnailProvider::new().find_icon_with_name_in_zip(data).map(|(bytes, _)| bytes)
}

const MANIFEST: &[u8] = br#"{"name":"App","icon":"icon.png"}"#;

/// Two entries of one name: the thumbnail took the first, the runtime the
/// last. The runtime refuses such a bundle now, and so the thumbnail is none.
#[test]
fn a_bundle_with_two_icons_of_one_name_has_no_thumbnail() {
    let data = zip(&[stored("manifest.json", MANIFEST), stored("icon.png", b"shown here"), stored("icon.png", b"the app's")]);
    assert_eq!(icon(&data), None);
}

/// An entry's local header that declares fewer bytes than its directory
/// record: the thumbnail read the local header's figure, the runtime the
/// directory's.
#[test]
fn the_icon_is_the_bytes_the_runtime_reads() {
    let data = zip(&[stored("manifest.json", MANIFEST), stored("icon.png", b"the whole icon")]);
    let header = data.windows(4).rposition(|w| w == crate::test_zip::LFH.to_le_bytes()).unwrap();
    let mut lying = data.clone();
    lying[header + 18..header + 22].copy_from_slice(&3u32.to_le_bytes());
    lying[header + 22..header + 26].copy_from_slice(&3u32.to_le_bytes());
    assert_eq!(icon(&lying).as_deref(), Some(&b"the whole icon"[..]));
}

/// An icon whose bytes are not what its entry's checksum says is no icon.
#[test]
fn an_icon_that_fails_its_checksum_is_no_icon() {
    let data = zip_with(&[stored("manifest.json", MANIFEST), stored("icon.png", b"the whole icon")], |n, record| {
        if n == 1 {
            record[16] ^= 0xff;
        }
    });
    assert_eq!(icon(&data), None);
}

fn svg(inner: &str) -> Vec<u8> {
    format!(r#"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">{inner}</svg>"#).into_bytes()
}

/// 300,000 groups inside each other, 1 MB of them, overflowed even the stack an icon has of its own,
/// and that ends the process.
#[test]
fn an_svg_icon_of_endless_groups_ends_nothing() {
    let provider = SoftNThumbnailProvider::new();
    for groups in [300_000, crate::MAX_SVG_ELEMENTS - 1] {
        assert!(provider.svg_to_hbitmap(&svg(&"<g>".repeat(groups)), 32).is_none());
        assert!(provider.svg_to_hbitmap(&svg(&format!("{}{}", "<g>".repeat(groups), "</g>".repeat(groups))), 32).is_none());
    }
    // Groups an entity holds are not among those written in the picture itself.
    let entities = format!(r#"<!DOCTYPE svg [<!ENTITY deep "{}">]>"#, "<g>".repeat(9000));
    let icon = [entities.as_bytes(), &svg("&deep;")].concat();
    assert!(provider.svg_to_hbitmap(&icon, 32).is_none());
}

/// A filter of a hundred bytes kept a processor busy for seconds, each time its folder was shown.
#[test]
fn an_svg_icon_with_a_costly_filter_is_not_drawn() {
    let filtered = |steps: &str, shapes: usize| {
        let shape = r#"<rect width="6" height="6" fill="red" filter="url(#f)"/>"#;
        crate::render_svg(&svg(&format!(r#"<filter id="f">{steps}</filter>{}"#, shape.repeat(shapes))), 64)
    };
    let shadow = r#"<feDropShadow dx="1" dy="1" stdDeviation="1"/>"#;
    // The shadow under a shape, as real icons have it.
    assert!(filtered(shadow, 3).expect("the icon was drawn").iter().any(|byte| *byte != 0));
    assert!(filtered(r#"<feMorphology operator="dilate" radius="4"/>"#, 1).is_none());
    assert!(filtered(r#"<feTurbulence baseFrequency=".05" numOctaves="8"/>"#, 1).is_none());
    assert!(filtered(r#"<feConvolveMatrix order="3" kernelMatrix="1 1 1 1 1 1 1 1 1"/>"#, 1).is_none());
    assert!(filtered(shadow, 1000).is_none());
    assert!(filtered(&shadow.repeat(1000), 1).is_none());
}

/// An icon that takes too long is given up, and two of those keep a third from being started.
#[test]
fn an_icon_is_waited_for_a_moment_only() {
    let late = std::sync::Mutex::new(Vec::new());
    let time = Duration::from_millis(50);
    let (finish, finished) = std::sync::mpsc::channel::<()>();
    let finished = std::sync::Arc::new(std::sync::Mutex::new(finished));
    assert_eq!(crate::in_time(&late, Duration::from_secs(30), || Some(1)), Some(1));
    let started = Instant::now();
    for _ in 0..crate::MAX_LATE_ICONS {
        let finished = finished.clone();
        assert_eq!(crate::in_time(&late, time, move || finished.lock().unwrap().recv().ok()), None);
    }
    assert_eq!(crate::in_time(&late, Duration::from_secs(30), || Some(2)), None);
    assert!(started.elapsed() < Duration::from_secs(10));
    drop(finish);
    while !late.lock().unwrap().iter().all(|thread| thread.is_finished()) {
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(crate::in_time(&late, Duration::from_secs(30), || Some(3)), Some(3));
}
