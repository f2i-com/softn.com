# Prism

Prism is a SoftN v2 HTML and JavaScript app. It draws one shaded triangle with a
vertex buffer and two short shaders. A Canvas 2D gradient draws the same triangle
when both WebGL versions are unavailable. The app needs no permissions or libraries.

## Try it

From the repository root, run `node examples/webgl/build.mjs`. Open
`examples/webgl/Prism.softn` in the SoftN web player. The label above the canvas
shows which renderer succeeded.

- **Automatic** tries WebGL 2, then WebGL 1, then Canvas 2D.
- **Try WebGL 1** skips the WebGL 2 request.
- **Use Canvas 2D** draws the fallback directly.

## Use the same pattern in another app

Start with [manifest.json](manifest.json) and [index.html](index.html). The
selection logic in [app.js](app.js) works with a normal HTML canvas.

```js
const canvas = document.getElementById('scene');
const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
if (gl) drawTriangle(gl);
else drawFlat(canvas.getContext('2d'));
```

The first successful request fixes the context type for that canvas. To switch
renderers, create a fresh canvas or load a new page as Prism does. The shaders
use GLSL ES 1.00 for compatibility with both versions.

In SoftN, ZIPP runs the app in a dedicated worker. The graphics proxy sends the
draw calls to an `OffscreenCanvas` and transfers the result to the displayed
canvas. Worker support can differ from the host page. Check the actual request
inside the app. Use `gl.readPixels` sparingly for diagnostics. It blocks until
the result is ready. The 2D canvas export path can return a blank image for GL.

## Verify in Chromium

With the repository dependencies and Playwright Chromium installed, run these
commands from the repository root.

```sh
npm run build -w @softn/container
node examples/webgl/build.mjs
node --test examples/webgl/browser.mjs
```

The test serves only local files through Playwright request interception.
It opens the packed archive in the built container and checks the label, ZIPP
worker load, closed shadow root and actual frame pixels. WebGL 2 and WebGL 1
use Chromium's SwiftShader software renderer. The third run disables WebGL,
GPU acceleration and the software rasterizer to exercise automatic fallback.
