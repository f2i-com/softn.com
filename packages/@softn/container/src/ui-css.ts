/**
 * Base ShadowRoot isolation CSS and optional `softn:ui.css` semantic design tokens.
 *
 * Unmodified compiled web apps receive ONLY `SHADOW_HOST_BASE_CSS` so their own
 * Tailwind / Bootstrap / custom CSS is never clobbered. Apps that link
 * `<link rel="stylesheet" href="softn:ui.css">` get the full ~4 KB token & utility sheet.
 */

/** The container's own element, styled from the root its frame is in: no sheet of the app's is in that root. */
export const FRAME_BASE_CSS = `
:host {
  display: block;
  position: relative;
  width: 100%;
  height: 100%;
  contain: content;
  box-sizing: border-box;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: inherit;
}
`;

/** The app's page, in the root the page is drawn in. */
export const PAGE_BASE_CSS = `
/* A popover, as a browser's own sheet has it, inside the app's box. In a layer of its own, ahead of the app's sheets: any of theirs has its way over it. */
@layer softn-page {
  [data-softn-popover] {
    position: fixed; inset: 0; width: fit-content; height: fit-content; margin: auto; z-index: 2147483000;
    border: solid; padding: 0.25em; overflow: auto; color: CanvasText; background-color: Canvas;
  }
  [data-softn-popover]:not([data-softn-popover-open]) { display: none; }
}
/* As wide as a page's body is by itself, which leaves room for its margins, and as tall as the page. */
[data-softn-viewport] {
  min-height: var(--softn-page-fill, 100%);
  box-sizing: border-box;
}
`;

export const SHADOW_HOST_BASE_CSS = FRAME_BASE_CSS + PAGE_BASE_CSS;

export const SOFTN_UI_CSS = `
:host, [data-softn-viewport] {
  --softn-bg: #f4f6f9;
  --softn-surface: #ffffff;
  --softn-border: #d5dce5;
  --softn-fg: #14181d;
  --softn-muted: #5a6472;
  --softn-primary: #4f46e5;
  --softn-primary-fg: #ffffff;
  --softn-accent: #6366f1;
  --softn-danger: #dc2626;
  --softn-success: #10b981;
  --softn-warning: #f59e0b;
  --softn-radius: 8px;
  --softn-space-xs: 0.375rem;
  --softn-space-sm: 0.625rem;
  --softn-space-md: 1rem;
  --softn-space-lg: 1.5rem;
  --softn-space-xl: 2rem;
  background: var(--softn-bg);
  color: var(--softn-fg);
  font-family: 'IBM Plex Sans', system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}
:host([data-theme="dark"]),
[data-softn-docroot][data-theme="dark"],
[data-softn-viewport][data-theme="dark"],
.softn-theme-dark [data-softn-viewport],
.softn-app[data-theme="dark"] {
  --softn-bg: #0f0f12;
  --softn-surface: #18181b;
  --softn-border: #27272a;
  --softn-fg: #fafafa;
  --softn-muted: #a1a1aa;
  --softn-primary: #6366f1;
  --softn-primary-fg: #ffffff;
  --softn-accent: #818cf8;
  --softn-danger: #ef4444;
}
.softn-app[data-theme="light"] {
  --softn-bg: #f4f6f9;
  --softn-surface: #ffffff;
  --softn-border: #d5dce5;
  --softn-fg: #14181d;
  --softn-muted: #5a6472;
  --softn-primary: #4f46e5;
  --softn-primary-fg: #ffffff;
  --softn-accent: #6366f1;
  --softn-danger: #dc2626;
}
[data-softn-viewport] *, [data-softn-viewport] *::before, [data-softn-viewport] *::after {
  box-sizing: border-box;
}
:where(canvas) {
  max-width: 100%;
  display: block;
}
.container { max-width: 960px; margin: 0 auto; padding: var(--softn-space-lg); }
.stack { display: flex; flex-direction: column; }
.row { display: flex; flex-direction: row; align-items: center; }
.between { justify-content: space-between; }
.wrap { flex-wrap: wrap; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
.gap-xs { gap: var(--softn-space-xs); }
.gap-sm { gap: var(--softn-space-sm); }
.gap-md { gap: var(--softn-space-md); }
.gap-lg { gap: var(--softn-space-lg); }
.card, .softn-card {
  background: var(--softn-surface);
  border: 1px solid var(--softn-border);
  border-radius: 12px;
  padding: var(--softn-space-md);
}
.badge, .softn-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.18rem 0.62rem;
  font-size: 0.75rem;
  font-weight: 600;
  border-radius: 999px;
  background: var(--softn-surface);
  border: 1px solid var(--softn-border);
  color: var(--softn-fg);
  white-space: nowrap;
}
.softn-badge--purple { background: rgba(99, 102, 241, 0.15); border-color: rgba(99, 102, 241, 0.35); color: #818cf8; }
.softn-badge--green, .softn-badge--success { background: rgba(16, 185, 129, 0.15); border-color: rgba(16, 185, 129, 0.35); color: #10b981; }
.softn-badge--blue, .softn-badge--info { background: rgba(59, 130, 246, 0.15); border-color: rgba(59, 130, 246, 0.35); color: #3b82f6; }
.softn-badge--orange, .softn-badge--warning { background: rgba(245, 158, 11, 0.16); border-color: rgba(245, 158, 11, 0.38); color: #f59e0b; }
.softn-badge--red, .softn-badge--error, .softn-badge--danger { background: rgba(239, 68, 68, 0.16); border-color: rgba(239, 68, 68, 0.38); color: #ef4444; }
.muted { color: var(--softn-muted); }
:where(button:not([class])), .btn, .softn-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.46rem 0.92rem;
  font-size: 0.85rem;
  font-weight: 500;
  font-family: inherit;
  border-radius: var(--softn-radius);
  border: 1px solid var(--softn-border);
  background: var(--softn-surface);
  color: inherit;
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease, transform 100ms ease, opacity 140ms ease;
}
.btn, .softn-btn { gap: 0.4rem; }
:where(button:not([class])):hover, .btn:hover, .softn-btn:hover { border-color: var(--softn-muted); }
:where(button:not([class])):active, .btn:active, .softn-btn:active { transform: translateY(0.5px); }
:where(button:not([class])):disabled, .softn-btn:disabled { opacity: 0.5; cursor: not-allowed; }
button.primary, .btn.primary, .softn-btn--primary {
  background: var(--softn-primary);
  border-color: var(--softn-primary);
  color: var(--softn-primary-fg);
  font-weight: 600;
}
.softn-btn--secondary {
  background: rgba(148, 163, 184, 0.16);
  border-color: rgba(148, 163, 184, 0.34);
  color: inherit;
}
.softn-btn--outline {
  background: transparent;
  border-color: rgba(148, 163, 184, 0.34);
  color: inherit;
}
.softn-btn--ghost {
  background: transparent;
  border-color: transparent;
  color: inherit;
}
.softn-btn--ghost:hover {
  background: rgba(148, 163, 184, 0.12);
}
button.danger, .btn.danger, .softn-btn--danger {
  background: var(--softn-danger);
  border-color: var(--softn-danger);
  color: #ffffff;
}
.softn-btn--xs { padding: 0.25rem 0.55rem; font-size: 0.74rem; }
.softn-btn--sm { padding: 0.36rem 0.74rem; font-size: 0.8rem; }
.softn-btn--lg { padding: 0.62rem 1.25rem; font-size: 0.95rem; }
:where(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
select,
textarea) {
  padding: 0.48rem 0.74rem;
  font-size: 0.875rem;
  font-family: inherit;
  border-radius: var(--softn-radius);
  border: 1px solid var(--softn-border);
  background: var(--softn-bg);
  color: var(--softn-fg);
  outline: none;
}
:where(input:focus, select:focus, textarea:focus) {
  border-color: var(--softn-accent);
  box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.18);
}
dialog {
  background: var(--softn-bg);
  color: var(--softn-fg);
  border: 1px solid var(--softn-border);
  border-radius: var(--softn-radius);
  padding: var(--softn-space-lg);
}
/* SoftN v1 Component Primitives */
.softn-app { width: 100%; min-height: 100%; background: var(--softn-bg); color: var(--softn-fg); }
.softn-divider { width: 100%; height: 1px; background: var(--softn-border); margin: 0.4rem 0; border: 0; }
.softn-nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 0.75rem;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  font-size: 0.85rem;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  justify-content: flex-start;
  transition: background 140ms ease, color 140ms ease;
}
.softn-nav-item:hover { background: rgba(148, 163, 184, 0.12); border-color: transparent; }
.softn-nav-item[data-active="true"] {
  background: rgba(99, 102, 241, 0.16);
  color: #6366f1;
  font-weight: 600;
}
.softn-switch {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  cursor: pointer;
  user-select: none;
  font-size: 0.86rem;
}
.softn-switch-track {
  position: relative;
  width: 38px;
  height: 22px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.35);
  transition: background 150ms ease;
  flex-shrink: 0;
}
.softn-switch-track[data-checked="true"] { background: #6366f1; }
.softn-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
  transition: transform 150ms ease;
}
.softn-switch-track[data-checked="true"] .softn-switch-thumb { transform: translateX(16px); }
.softn-progress {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.22);
  overflow: hidden;
}
.softn-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6366f1, #8b5cf6);
  transition: width 220ms ease;
}
.softn-slider { width: 100%; accent-color: #6366f1; cursor: pointer; }
.softn-tabs-list {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem;
  border-radius: 10px;
  background: rgba(148, 163, 184, 0.12);
  border: 1px solid var(--softn-border);
}
.softn-tab-btn {
  padding: 0.36rem 0.8rem;
  border-radius: 7px;
  border: 0;
  background: transparent;
  color: var(--softn-muted);
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
}
.softn-tab-btn[data-active="true"] {
  background: var(--softn-surface);
  color: var(--softn-fg);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}
.softn-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 900;
  background: rgba(9, 9, 11, 0.62);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
}
.softn-modal {
  width: 100%;
  max-width: 520px;
  max-height: 85vh;
  overflow: auto;
  background: var(--softn-surface);
  color: var(--softn-fg);
  border: 1px solid var(--softn-border);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.42);
  padding: 1.25rem;
}
.softn-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-bottom: 0.85rem;
  margin-bottom: 0.9rem;
  border-bottom: 1px solid var(--softn-border);
}
.softn-grid { display: grid; width: 100%; }
.softn-grid > * { min-width: 0; }
@media (max-width: 720px) {
  .softn-grid { grid-template-columns: 1fr !important; }
}
.softn-marquee { overflow: hidden; width: 100%; position: relative; }
.softn-marquee-track {
  display: inline-flex;
  align-items: center;
  gap: 2rem;
  white-space: nowrap;
  animation: softn-marquee-scroll 18s linear infinite;
}
.softn-marquee[data-pause-hover="true"]:hover .softn-marquee-track { animation-play-state: paused; }
@keyframes softn-marquee-scroll {
  0% { transform: translateX(0); }
  100% { transform: translateX(-50%); }
}
.softn-anim { animation-duration: 550ms; animation-fill-mode: both; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
.softn-anim--fadeIn { animation-name: softn-fadeIn; }
.softn-anim--fadeUp, .softn-anim--slideUp { animation-name: softn-fadeUp; }
.softn-anim--fadeDown { animation-name: softn-fadeDown; }
.softn-anim--fadeLeft { animation-name: softn-fadeLeft; }
.softn-anim--fadeRight { animation-name: softn-fadeRight; }
.softn-anim--scaleIn { animation-name: softn-scaleIn; }
.softn-anim--bounceIn { animation-name: softn-bounceIn; }
.softn-anim-hover { transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1); }
.softn-anim-hover:hover { transform: translateY(-4px) scale(1.03); }
@keyframes softn-fadeIn { from { opacity: 0; } to { opacity: 1; } }
@keyframes softn-fadeUp { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
@keyframes softn-fadeDown { from { opacity: 0; transform: translateY(-14px); } to { opacity: 1; transform: translateY(0); } }
@keyframes softn-fadeLeft { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: translateX(0); } }
@keyframes softn-fadeRight { from { opacity: 0; transform: translateX(-16px); } to { opacity: 1; transform: translateX(0); } }
@keyframes softn-scaleIn { from { opacity: 0; transform: scale(0.9); } to { opacity: 1; transform: scale(1); } }
@keyframes softn-bounceIn { 0% { opacity: 0; transform: scale(0.84); } 65% { opacity: 1; transform: scale(1.04); } 100% { transform: scale(1); } }
.softn-sortable { display: flex; flex-direction: column; gap: 0.5rem; }
.softn-sortable-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 0.85rem;
  border-radius: 10px;
  border: 1px solid var(--softn-border);
  background: var(--softn-bg);
  transition: transform 140ms ease, box-shadow 140ms ease, border-color 140ms ease;
  user-select: none;
}
.softn-sortable-item[data-dragging="true"] {
  transition: none;
  border-color: #6366f1;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.34);
  z-index: 20;
  position: relative;
}
.softn-sortable-item[data-drop-target="true"] {
  border-color: #6366f1;
  background: rgba(99, 102, 241, 0.1);
}
.softn-drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 28px;
  border-radius: 6px;
  color: var(--softn-muted);
  cursor: grab;
  touch-action: none;
  flex-shrink: 0;
  font-size: 14px;
  letter-spacing: -1px;
}
.softn-drag-handle:hover { background: rgba(148, 163, 184, 0.16); color: var(--softn-fg); }
.softn-drag-handle:active { cursor: grabbing; }
.softn-draggable { touch-action: none; user-select: none; }
.softn-chart-wrap { width: 100%; display: flex; flex-direction: column; gap: 0.5rem; }
.softn-chart-svg { width: 100%; height: auto; display: block; overflow: visible; }
.softn-chart-legend { display: flex; flex-wrap: wrap; gap: 0.85rem; align-items: center; justify-content: center; font-size: 0.75rem; color: var(--softn-muted); }
.softn-chart-legend-item { display: inline-flex; align-items: center; gap: 0.35rem; }
.softn-chart-dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; flex-shrink: 0; }
.softn-scene3d {
  width: 100%;
  min-height: 360px;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  border-radius: 10px;
  overflow: hidden;
  user-select: none;
}
@media (max-width: 768px) {
  .softn-modal { max-height: 85dvh; }
  :where(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
  select,
  textarea) {
    font-size: max(16px, 1rem);
  }
}
@media (pointer: coarse) {
  .softn-sortable-item {
    gap: 0.4rem;
    padding: 0.5rem;
  }
  .softn-sortable-item .softn-btn {
    min-width: 40px;
    min-height: 40px;
    padding: 0;
    font-size: 1rem;
  }
  .softn-drag-handle {
    width: 40px;
    height: 40px;
    font-size: 16px;
  }
}
`;
