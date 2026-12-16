const canvas = document.getElementById('scene');
const status = document.getElementById('status');
const version = new URLSearchParams(location.search).get('version');

// Use one canvas. Only a successful request locks it to a context type.
function draw() {
  const gl2 = !version && canvas.getContext('webgl2');
  const gl = gl2 || (version !== '2d' && canvas.getContext('webgl'));
  if (gl) {
    drawTriangle(gl);
    return gl2 ? 'WebGL 2' : 'WebGL 1';
  }
  drawFlat(canvas.getContext('2d'));
  return version === '2d' ? 'Canvas 2D' : 'WebGL unavailable · Canvas 2D';
}

// GLSL ES 1.00 works with both WebGL versions. Draw once, without an animation loop.
function drawTriangle(gl) {
  const program = gl.createProgram();
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, `
    attribute vec2 position;
    varying float shade;
    void main() {
      shade = position.x + 0.5;
      gl_Position = vec4(position, 0.0, 1.0);
    }`);
  attach(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying float shade;
    void main() {
      vec3 color = mix(vec3(72., 209., 255.), vec3(215., 126., 237.), shade);
      gl_FragColor = vec4(color / 255., 1.);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.64, 0.5, -0.64, 0, 0.74]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.clearColor(12 / 255, 20 / 255, 39 / 255, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.deleteBuffer(buffer);
  gl.useProgram(null);
  gl.deleteProgram(program);
}

function drawFlat(ctx) {
  ctx.fillStyle = '#0c1427';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const color = ctx.createLinearGradient(120, 0, 360, 0);
  color.addColorStop(0, '#48d1ff');
  color.addColorStop(1, '#d77eed');
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(120, 246);
  ctx.lineTo(360, 246);
  ctx.lineTo(240, 39);
  ctx.closePath();
  ctx.fill();
}

try {
  status.textContent = draw();
} catch (error) {
  status.textContent = 'Drawing failed. Try Canvas 2D.';
  console.error(error);
}
