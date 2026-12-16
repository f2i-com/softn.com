import * as THREE from 'three';

// Keep a full Driftwood scene within the triangle budget. Bound large surfaces
// and pathological overdraw separately from geometry and framebuffer storage.
const maxPixels = 320_000;
const maxTriangles = 420_000;
const maxSamples = 16_000_000;
const srgb = Uint8Array.from({ length: 4096 }, (_, i) => {
  const x = i / 4095;
  return Math.round(255 * (x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055));
});
const channel = (x: number) => srgb[Math.round(Math.max(0, Math.min(1, x)) * 4095)];

/** Editor-only CPU preview of the live scene graph. No simulation or scheduler.
 * Draw solid geometry at its authored pose, without textures or GLSL effects. */
export function softwarePreview(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('A 2D drawing surface is unavailable.');
  let frame: ImageData | undefined;
  let pixels = new Uint32Array(0), depth = new Float32Array(0);
  let disposed = false;
  const rgba = new Uint8ClampedArray([0, 0, 0, 255]);
  const packed = new Uint32Array(rgba.buffer);
  function pack(color: THREE.Color) {
    rgba[0] = channel(color.r);
    rgba[1] = channel(color.g);
    rgba[2] = channel(color.b);
    return packed[0];
  }

  function setSize(w: number, h: number) {
    if (disposed || !Number.isFinite(w * h) || w <= 0 || h <= 0) return;
    const scale = Math.min(1, Math.sqrt(maxPixels / (w * h)), 1024 / Math.max(w, h));
    const width = Math.max(1, Math.floor(w * scale)), height = Math.max(1, Math.floor(h * scale));
    if (width === frame?.width && height === frame.height) return;
    canvas.width = width;
    canvas.height = height;
    frame = context!.createImageData(width, height);
    pixels = new Uint32Array(frame.data.buffer);
    depth = new Float32Array(width * height);
  }

  const background = new THREE.Color(0x252a35), tint = new THREE.Color(), color = new THREE.Color();
  const vp = new THREE.Matrix4(), matrix = new THREE.Matrix4(), frustum = new THREE.Frustum(), bounds = new THREE.Sphere();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const normal = new THREE.Vector3(), edge = new THREE.Vector3();
  const clip = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
  const clipped = Array.from({ length: 4 }, () => new THREE.Vector4());

  function render(scene: THREE.Scene, camera: THREE.Camera) {
    if (!frame || disposed) return;
    const { width, height } = frame;
    pixels.fill(pack(scene.background instanceof THREE.Color ? scene.background : background));
    depth.fill(Infinity);
    scene.updateMatrixWorld();
    camera.updateWorldMatrix(true, false);
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp);
    const lights: { direction: THREE.Vector3; color: THREE.Color }[] = [];
    const ambient = new THREE.Color(.4, .4, .44), emission = new THREE.Color();
    for (const light of scene.children) {
      if (!light.visible) continue;
      if (light instanceof THREE.DirectionalLight && lights.length < 3) {
        const direction = light.getWorldPosition(new THREE.Vector3()).sub(light.target.getWorldPosition(edge)).normalize();
        lights.push({ direction, color: light.color.clone().multiplyScalar(light.intensity * .36) });
      } else if (light instanceof THREE.HemisphereLight || light instanceof THREE.AmbientLight) {
        ambient.add(color.copy(light.color).multiplyScalar(light.intensity * .12));
      }
    }
    let triangles = maxTriangles, samples = maxSamples, draws = 4096, batches = 8192;
    let material: THREE.MeshStandardMaterial, mirrored: boolean;
    let colors: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
    let i: number, j: number, k: number;

    function raster(p: THREE.Vector4, q: THREE.Vector4, r: THREE.Vector4) {
      if (p.w <= 0 || q.w <= 0 || r.w <= 0) return;
      const ax = (1 + p.x / p.w) * width / 2, ay = (1 - p.y / p.w) * height / 2;
      const bx = (1 + q.x / q.w) * width / 2, by = (1 - q.y / q.w) * height / 2;
      const cx = (1 + r.x / r.w) * width / 2, cy = (1 - r.y / r.w) * height / 2;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - .5)), x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - .5));
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - .5)), y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - .5));
      if (x0 > x1 || y0 > y1) return;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (!Number.isFinite(area) || Math.abs(area) < 1e-7) return;
      const front = (area < 0) !== mirrored;
      if (material.side !== THREE.DoubleSide && front !== (material.side === THREE.FrontSide)) return;
      samples -= (x1 - x0 + 1) * (y1 - y0 + 1);
      if (samples < 0) return;

      color.copy(material.color).multiply(tint);
      if (colors && material.vertexColors) {
        color.r *= (colors.getX(i) + colors.getX(j) + colors.getX(k)) / 3;
        color.g *= (colors.getY(i) + colors.getY(j) + colors.getY(k)) / 3;
        color.b *= (colors.getZ(i) + colors.getZ(j) + colors.getZ(k)) / 3;
      }
      if (!(material instanceof THREE.MeshBasicMaterial)) {
        normal.subVectors(b, a).cross(edge.subVectors(c, a)).normalize();
        if (area > 0) normal.negate();
        const sky = .9 + .2 * normal.y;
        let red = ambient.r * sky, green = ambient.g * sky, blue = ambient.b * sky;
        for (const light of lights) {
          const dot = Math.max(0, normal.dot(light.direction));
          red += dot * light.color.r; green += dot * light.color.g; blue += dot * light.color.b;
        }
        color.r *= red; color.g *= green; color.b *= blue;
        if (material.emissive) color.add(emission.copy(material.emissive).multiplyScalar(material.emissiveIntensity));
      }
      const fill = pack(color);
      // NDC depth is affine in screen space. Step two barycentric coordinates
      // from the first pixel centre along each scanline.
      const az = p.z / p.w, dz1 = q.z / q.w - az, dz2 = r.z / r.w - az;
      const du = (cy - ay) / area, dv = (ay - by) / area;
      for (let y = y0; y <= y1; y++) {
        let u = (x0 + .5 - ax) * du + (y + .5 - ay) * (ax - cx) / area;
        let v = (x0 + .5 - ax) * dv + (y + .5 - ay) * (bx - ax) / area;
        for (let at = y * width + x0, last = y * width + x1; at <= last; at++, u += du, v += dv) {
          if (u < -1e-8 || v < -1e-8 || u + v > 1.00000001) continue;
          const z = az + u * dz1 + v * dz2;
          if (z >= -1.000001 && z <= 1 && z < depth[at]) {
            depth[at] = z;
            pixels[at] = fill;
          }
        }
      }
    }

    function triangle() {
      clip[0].set(a.x, a.y, a.z, 1).applyMatrix4(vp);
      clip[1].set(b.x, b.y, b.z, 1).applyMatrix4(vp);
      clip[2].set(c.x, c.y, c.z, 1).applyMatrix4(vp);
      if (clip[0].z >= -clip[0].w && clip[1].z >= -clip[1].w && clip[2].z >= -clip[2].w) {
        return raster(clip[0], clip[1], clip[2]);
      }
      // Clip polygons crossing the near plane before perspective division.
      let count = 0, previous = clip[2];
      for (const vertex of clip) {
        const start = previous.z + previous.w, end = vertex.z + vertex.w;
        if ((start < 0) !== (end < 0)) clipped[count++].lerpVectors(previous, vertex, start / (start - end));
        if (end >= 0) clipped[count++].copy(vertex);
        previous = vertex;
      }
      if (count >= 3) raster(clipped[0], clipped[1], clipped[2]);
      if (count === 4) raster(clipped[0], clipped[2], clipped[3]);
    }

    scene.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || !mesh.layers.test(camera.layers) || triangles <= 0 || samples <= 0 || draws <= 0) return;
      const geometry: THREE.BufferGeometry = mesh.geometry;
      const position = geometry.getAttribute('position'), index = geometry.index;
      // A foliage or particle shader may own thousands of instances. Skip it
      // before charging draw work that belongs to the solid meshes after it.
      if (!position || mesh.material instanceof THREE.ShaderMaterial) return;
      colors = geometry.getAttribute('color');
      const { start, count } = geometry.drawRange;
      const end = Math.min(index?.count ?? position.count, start + count);
      const instances = mesh instanceof THREE.InstancedMesh ? mesh : undefined;
      const groups = Array.isArray(mesh.material) ? geometry.groups : [{ start, count, materialIndex: 0 }];
      for (let n = 0; n < (instances?.count ?? 1) && draws > 0 && batches > 0; n++) {
        draws--;
        tint.set(0xffffff);
        if (instances) {
          instances.getMatrixAt(n, matrix);
          matrix.premultiply(mesh.matrixWorld);
          if (instances.instanceColor) instances.getColorAt(n, tint);
        } else matrix.copy(mesh.matrixWorld);
        if (mesh.frustumCulled && geometry.boundingSphere &&
            !frustum.intersectsSphere(bounds.copy(geometry.boundingSphere).applyMatrix4(matrix))) continue;
        mirrored = matrix.determinant() < 0;
        for (const group of groups) {
          if (--batches < 0) return;
          material = Array.isArray(mesh.material) ? mesh.material[group.materialIndex ?? 0] : mesh.material;
          if (!material?.visible || !material.color || material instanceof THREE.ShaderMaterial ||
              material.wireframe || !material.depthTest || material.opacity < .5) continue;
          const stop = Math.min(end, group.start + group.count);
          for (let offset = Math.max(start, group.start); offset + 2 < stop; offset += 3) {
            if (--triangles < 0 || samples <= 0) return;
            i = index ? index.getX(offset) : offset;
            j = index ? index.getX(offset + 1) : offset + 1;
            k = index ? index.getX(offset + 2) : offset + 2;
            a.fromBufferAttribute(position, i).applyMatrix4(matrix);
            b.fromBufferAttribute(position, j).applyMatrix4(matrix);
            c.fromBufferAttribute(position, k).applyMatrix4(matrix);
            triangle();
          }
        }
      }
    });
    context!.putImageData(frame, 0, 0);
  }

  return { setSize, render, dispose() {
    disposed = true;
    frame = undefined;
    pixels = new Uint32Array(0);
    depth = new Float32Array(0);
    canvas.width = canvas.height = 1;
  } };
}
