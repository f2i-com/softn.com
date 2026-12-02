//! SoftN Core — Single-source-of-truth Rust kernel for SoftN v2 Web Containers.
//!
//! Compiles to both `wasm32-unknown-unknown` (inside `softn-wasm`, powering the
//! browser host and Web Workers) and native targets (`softn-cli` and `softn-server`),
//! guaranteeing identical security policy enforcement across every runtime surface.

pub mod archive;
#[cfg(feature = "full")]
pub mod capabilities;
#[cfg(feature = "full")]
pub mod cookies;
#[cfg(feature = "full")]
pub mod css;
#[cfg(feature = "full")]
pub mod egress;
#[cfg(feature = "full")]
pub mod esm;
#[cfg(feature = "full")]
pub mod htaccess;
#[cfg(feature = "full")]
pub mod html;
#[cfg(feature = "full")]
pub mod jsx;
pub mod legacy_ui;
#[cfg(feature = "full")]
pub mod xdb;
#[cfg(feature = "full")]
pub mod zip;

pub const RUNTIME_VERSION: &str = "2.0.0";
pub const VIRTUAL_ORIGIN: &str = "https://app.softn.local";
