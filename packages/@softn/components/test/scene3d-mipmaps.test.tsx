/**
 * Some phones' drivers lose the graphics over `generateMipmap`. A scene makes
 * the smaller copies of its pictures itself there. How is tested in
 * @softn/container; this is that a scene asks for it.
 */

import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { Scene3D } from '../src/threed/Scene3D';
import { stubFrames } from './scene3d-doubles';

const phone = vi.hoisted(() => ({ chip: '', generateMipmap: () => {}, context: {} as { generateMipmap?: () => void } }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  const { TestWebGLRenderer } = await import('./scene3d-doubles');
  class PhoneRenderer extends TestWebGLRenderer {
    getContext() {
      phone.context = {
        generateMipmap: phone.generateMipmap, texStorage2D() {}, texStorage3D() {}, blitFramebuffer() {},
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => phone.chip,
      } as { generateMipmap: () => void };
      return phone.context;
    }
  }
  return { ...actual, WebGLRenderer: PhoneRenderer };
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  stubFrames();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('makes the smaller copies itself on a chip that loses its graphics over them, and nowhere else', () => {
  phone.chip = 'ANGLE (ARM, Mali-G715, OpenGL ES 3.2)';
  act(() => root.render(<Scene3D key="phone" />));
  expect(phone.context.generateMipmap).toBeTypeOf('function');
  expect(phone.context.generateMipmap).not.toBe(phone.generateMipmap);
  phone.chip = 'ANGLE (NVIDIA, Vulkan 1.4)';
  act(() => root.render(<Scene3D key="computer" />));
  expect(phone.context.generateMipmap).toBe(phone.generateMipmap);
});
