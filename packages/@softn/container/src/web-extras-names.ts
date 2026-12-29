/**
 * What an app's code names that a part of the guest's browser is kept apart for.
 *
 * Every line of the guest's program is compiled at every start of every app, so what few
 * apps call (a table's insertRow, a TransformStream, an XML document) is in
 * guest-web-extras.ts, a group each, and a group is compiled only for an app one of whose
 * files names something of it. A name written nowhere in the app's files (put together from
 * pieces, or in a script read from another site) finds the browser without that group.
 */
export const WEB_EXTRA_NAMES = {
  // First, so that what the others write of dates and numbers is by it too.
  locale: /\bIntl\b|\b(?:toLocale(?:String|DateString|TimeString|UpperCase|LowerCase)|localeCompare)\b/,
  table: /\b(?:insertRow|insertCell|deleteRow|deleteCell|createTHead|createTBody|createTFoot|createCaption|deleteTHead|deleteTFoot|deleteCaption|tBodies|tHead|tFoot|rowIndex|sectionRowIndex|cellIndex)\b|\.(?:rows|cells|caption)\b/,
  fields: /\bnew\s+(?:\w+\.)?Option\b|\b(?:stepUp|stepDown|setRangeText|setSelectionRange|selectionStart|selectionEnd|selectionDirection|textLength)\b|\.(?:select\(\)|control\b)/,
  document: /\.(?:forms|images|links|embeds|anchors)\b|\b(?:createEvent|compareDocumentPosition|isEqualNode)\b/,
  css: /\bCSS\s*(?:\?\.|\.|&&|\|\||\))|['"]CSS['"]/,
  performance: /\.(?:mark|measure|clearMarks|clearMeasures|getEntries(?:ByName|ByType)?)\b|\bPerformanceObserver\b/,
  text: /\b(?:windows-125[24]|latin-?1|iso-?8859-1|us-ascii|ascii)\b/i,
  response: /\bResponse\s*\.\s*(?:error|redirect)\b|\.formData\b/,
  streams: /\b(?:TransformStream|WritableStream|TextEncoderStream|CountQueuingStrategy|ByteLengthQueuingStrategy|pipeTo)\b|\.tee\b|\bReadableStream\.from\b/,
  channel: /\bBroadcastChannel\b/,
  range: /\b(?:createRange|Range\s*\(|surroundContents|extractContents|cloneContents|deleteContents|compareBoundaryPoints)/,
  path: /\b(?:Path2D|isPointInPath|isPointInStroke|getTransform|createPattern|createConicGradient|DOMMatrix(?:ReadOnly)?|DOMPoint(?:ReadOnly)?|WebKitCSSMatrix)\b/,
  xml: /\b(?:DOMParser|XMLSerializer|responseXML)\b/,
  styles: /\bgetComputedStyle\b/,
  // After the fields' selection, which it goes by.
  clipboard: /clipboard|\bexecCommand\b/i,
  popover: /popover/i,
  pointer: /pointer-?lock/i,
  gamepad: /gamepad/i,
  media: /<(?:audio|video)\b|['"`](?:audio|video)['"`]|\b(?:canPlayType|canplaythrough|loadedmetadata|HTML(?:Audio|Video|Media)Element)\b/i,
  // `new Audio()` is an element too for an app that asks it what only an element tells: a library that plays sound does.
  player: /\b(?:canPlayType|canplaythrough|loadedmetadata|HTML(?:Audio|Media)Element)\b/,
  sound: /AudioContext/,
  // The samples of a sound file or a rendering are kept for an app that reads them.
  samples: /\b(?:getChannelData|copyFromChannel|copyToChannel)\b/,
} as const;

export type WebExtra = keyof typeof WEB_EXTRA_NAMES;

/** The groups an app's files name, in the order they are compiled. */
export function webExtrasNamed(texts: readonly string[]): WebExtra[] {
  const named = (Object.keys(WEB_EXTRA_NAMES) as WebExtra[]).filter((name) => texts.some((text) => WEB_EXTRA_NAMES[name].test(text)));
  // A sheet's @supports is asked of CSS.supports when an element's style is read from it.
  if (named.includes('styles') && !named.includes('css') && texts.some((text) => text.includes('@supports'))) named.unshift('css');
  return named;
}
