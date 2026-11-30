//! SoftN Core — Single-source-of-truth Rust kernel for SoftN v2 Web Containers.
//!
//! Compiles to both `wasm32-unknown-unknown` (inside `softn-wasm`, powering the
//! browser host and Web Workers) and native targets (`softn-cli` and `softn-server`),
//! guaranteeing identical security policy enforcement across every runtime surface.

pub mod archive;
pub mod capabilities;
pub mod cookies;
pub mod css;
pub mod egress;
pub mod esm;
pub mod htaccess;
pub mod html;
pub mod jsx;
pub mod legacy_ui;
pub mod xdb;
pub mod zip;

pub const RUNTIME_VERSION: &str = "2.0.0";
pub const VIRTUAL_ORIGIN: &str = "https://app.softn.local";
