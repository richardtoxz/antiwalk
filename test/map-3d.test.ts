import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { drawBusIcon, normalizeBusColor } from '../lib/map/bus-icon.ts';
import { isValidLngLat } from '../lib/map/features.ts';
import { createBus } from '../lib/map/models/bus-model.ts';
import { createCanvasTexture, drawRoundRect, isSharedResource } from '../lib/map/models/canvas-texture.ts';
import { createStop, STOP_TYPES, type StopType } from '../lib/map/models/stop-model.ts';
import {
  clearSlow3D,
  deviceLooksCapable,
  isMarkedSlow,
  markSlow3D,
  resetRenderModeProbeCache,
  resolveUses3D,
  SLOW_3D_TTL_MS,
} from '../lib/map/render-mode.ts';
import { mapTilesAbsoluteUrl } from '../lib/map/style.ts';
import { bake, createTransit3DLayer, disposeTemplate } from '../lib/map/transit-3d-layer.ts';

interface Mock2DContext {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  textAlign: string;
  textBaseline: string;
  font: string;
  shadowColor: string;
  shadowBlur: number;
  fillHistory: string[];
  usedFallbackCurves: number;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
}

function createMock2DContext(): Mock2DContext {
  let fillStyle = '#000000';
  const ctx: Mock2DContext = {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
      ctx.fillHistory.push(value);
    },
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    font: '10px sans-serif',
    shadowColor: '',
    shadowBlur: 0,
    fillHistory: [],
    usedFallbackCurves: 0,
    save() {},
    restore() {},
    scale() {},
    translate() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {
      ctx.usedFallbackCurves++;
    },
    arc() {},
    fill() {},
    stroke() {},
    fillRect() {},
    fillText() {},
    measureText(text: string) {
      return { width: text.length * 10 };
    },
    getImageData(_x: number, _y: number, w: number, h: number) {
      return { data: new Uint8ClampedArray(w * h * 4) };
    },
  };
  return ctx;
}

function withMockDocument<T>(
  options: { returnNull2D?: boolean; webgl2?: boolean } = {},
  run: (state: { created2DCanvases: number; contexts: Mock2DContext[] }) => T,
): T {
  const prevDocument = globalThis.document;
  const state = { created2DCanvases: 0, contexts: [] as Mock2DContext[] };

  const mockDocument = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext(kind: string) {
          if (kind === '2d') {
            if (options.returnNull2D) return null;
            state.created2DCanvases++;
            const ctx = createMock2DContext();
            state.contexts.push(ctx);
            return ctx;
          }
          if (kind === 'webgl2') {
            if (!options.webgl2) return null;
            return {
              getExtension() {
                return { loseContext() {} };
              },
            };
          }
          return null;
        },
      };
    },
  };

  Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true, writable: true });
  try {
    return run(state);
  } finally {
    if (prevDocument === undefined) {
      Reflect.deleteProperty(globalThis, 'document');
    } else {
      Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true, writable: true });
    }
  }
}

function collectGroupResources(group: THREE.Object3D) {
  let meshCount = 0;
  let shadowMeshes = 0;
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const sharedTextures = new Set<THREE.Texture>();
  const uniqueTextures = new Set<THREE.Texture>();

  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    meshCount++;
    if (object.castShadow || object.receiveShadow) shadowMeshes++;
    geometries.add(object.geometry);
    const list = Array.isArray(object.material) ? object.material : [object.material];
    for (const mat of list) {
      materials.add(mat);
      if ('map' in mat && mat.map instanceof THREE.Texture) {
        if (isSharedResource(mat.map)) sharedTextures.add(mat.map);
        else uniqueTextures.add(mat.map);
      }
    }
  });

  return { meshCount, shadowMeshes, geometries, materials, sharedTextures, uniqueTextures };
}

test('canvas-texture handles null 2D context gracefully and falls back when ctx.roundRect is absent', () => {
  const ctx = createMock2DContext();
  drawRoundRect(ctx as unknown as CanvasRenderingContext2D, 0, 0, 100, 50, [10, 10, 0, 0]);
  assert.ok(ctx.usedFallbackCurves >= 2);

  withMockDocument({ returnNull2D: true }, () => {
    const tex = createCanvasTexture(64, 64, () => {
      assert.fail('draw callback should not run when 2D context is null');
    });
    assert.equal(tex, null);

    // Neither createBus nor createStop throws when getContext("2d") returns null under memory pressure.
    const bus = createBus({ operator: 'marechal', line: '0.110', destination: 'Plano Piloto' });
    const stop = createStop({ type: 'concrete', name: 'Rodoviária' });
    assert.ok(bus.children.length > 0);
    assert.ok(stop.children.length > 0);
  });
});

test('createBus + bake cuts draw calls to 12-18 meshes, shares static textures, and disposes safely', () => {
  withMockDocument({}, (state) => {
    const rawBus1 = createBus({ operator: 'marechal', line: '0.110', destination: 'Rodoviária' });
    const rawGeometries: THREE.BufferGeometry[] = [];
    let rawDisposed = 0;
    rawBus1.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        rawGeometries.push(obj.geometry);
        const origDispose = obj.geometry.dispose.bind(obj.geometry);
        obj.geometry.dispose = () => {
          rawDisposed++;
          origDispose();
        };
      }
    });

    const bakedBus1 = bake(rawBus1);
    assert.equal(rawDisposed, rawGeometries.length, 'bake() must dispose every original unmerged geometry');

    const stats1 = collectGroupResources(bakedBus1);
    assert.ok(stats1.meshCount >= 12 && stats1.meshCount <= 18, `expected 12..18 baked bus meshes, got ${stats1.meshCount}`);
    assert.equal(stats1.shadowMeshes, 0, 'dead castShadow/receiveShadow flags must stay disabled');
    assert.ok(stats1.uniqueTextures.size <= 4, `expected <= 4 per-bus CanvasTextures, got ${stats1.uniqueTextures.size}`);
    assert.equal(stats1.sharedTextures.size, 1, 'static markings share a single atlas CanvasTexture');

    const canvasesAfterFirstBus = state.created2DCanvases;
    const bakedBus2 = bake(createBus({ operator: 'urbi', line: '0.301', destination: 'Taguatinga' }));
    const canvasesCreatedForSecondBus = state.created2DCanvases - canvasesAfterFirstBus;
    assert.ok(
      canvasesCreatedForSecondBus <= 4,
      `second bus template should create <= 4 new CanvasTextures, created ${canvasesCreatedForSecondBus}`,
    );

    const stats2 = collectGroupResources(bakedBus2);
    const sharedTex1 = [...stats1.sharedTextures][0];
    const sharedTex2 = [...stats2.sharedTextures][0];
    assert.equal(sharedTex1, sharedTex2, 'bus templates must share the exact same static decal CanvasTexture singleton');

    // Spy on dispose() to ensure disposeTemplate() frees per-bus textures but NEVER shared singletons.
    let sharedTextureDisposed = 0;
    const origSharedTexDispose = sharedTex1.dispose.bind(sharedTex1);
    sharedTex1.dispose = () => {
      sharedTextureDisposed++;
      origSharedTexDispose();
    };

    let uniqueTexturesDisposed = 0;
    for (const tex of stats1.uniqueTextures) {
      const orig = tex.dispose.bind(tex);
      tex.dispose = () => {
        uniqueTexturesDisposed++;
        orig();
      };
    }

    let sharedMaterialsDisposed = 0;
    for (const mat of stats1.materials) {
      if (!isSharedResource(mat)) continue;
      const orig = mat.dispose.bind(mat);
      mat.dispose = () => {
        sharedMaterialsDisposed++;
        orig();
      };
    }

    disposeTemplate(bakedBus1);
    assert.equal(sharedTextureDisposed, 0, 'shared textures must never be disposed by disposeTemplate');
    assert.equal(sharedMaterialsDisposed, 0, 'shared materials must never be disposed by disposeTemplate');
    assert.equal(uniqueTexturesDisposed, stats1.uniqueTextures.size, 'per-bus textures must be disposed');
    disposeTemplate(bakedBus2);
  });
});

test('createStop reuses 1 name texture for front/back and shares the global busSignTexture across stops', () => {
  withMockDocument({}, (state) => {
    const bakedStop1 = bake(createStop({ type: 'concrete', name: 'Quadra 102 Sul' }));
    const stats1 = collectGroupResources(bakedStop1);
    assert.equal(stats1.uniqueTextures.size, 1, 'stop front/back label must share 1 CanvasTexture');
    assert.equal(stats1.sharedTextures.size, 1, 'stop must reference the global shared busSignTexture');
    assert.equal(stats1.shadowMeshes, 0);

    const canvasesBeforeStop2 = state.created2DCanvases;
    const bakedStop2 = bake(createStop({ type: 'concrete', name: 'Quadra 204 Norte' }));
    assert.equal(state.created2DCanvases - canvasesBeforeStop2, 1, 'second stop must only allocate 1 new CanvasTexture');

    const stats2 = collectGroupResources(bakedStop2);
    assert.equal(
      [...stats1.sharedTextures][0],
      [...stats2.sharedTextures][0],
      'all stops must reuse the same global busSignTexture singleton',
    );

    // Every stop variant bakes cleanly.
    for (const type of Object.keys(STOP_TYPES) as StopType[]) {
      const baked = bake(createStop({ type, name: `Parada ${type}` }));
      assert.ok(baked.children.length > 0);
      disposeTemplate(baked);
    }

    disposeTemplate(bakedStop1);
    disposeTemplate(bakedStop2);
  });
});

test('bus-icon validates colors with #F5A300 fallback and works without ctx.roundRect', () => {
  assert.equal(normalizeBusColor('#449612'), '#449612');
  assert.equal(normalizeBusColor('rgb(10, 20, 30)'), 'rgb(10, 20, 30)');
  assert.equal(normalizeBusColor('not-a-color'), '#F5A300');
  assert.equal(normalizeBusColor('#12'), '#F5A300');
  assert.equal(normalizeBusColor(''), '#F5A300');
  assert.equal(normalizeBusColor('transparent'), '#F5A300');

  withMockDocument({}, (state) => {
    const icon = drawBusIcon('invalid-css-color');
    assert.ok(icon !== null);
    assert.equal(icon.width, 44);
    assert.equal(icon.height, 92);
    assert.ok(state.contexts[0].usedFallbackCurves > 0);
    assert.ok(state.contexts[0].fillHistory.includes('#F5A300'));
  });
});

test('mapTilesAbsoluteUrl resolves against origin (safe for /viagem/[token]) and guards SSR', () => {
  const prevWindow = globalThis.window;
  try {
    Reflect.deleteProperty(globalThis, 'window');
    assert.equal(mapTilesAbsoluteUrl('/map/df.pmtiles'), '/map/df.pmtiles');

    Object.defineProperty(globalThis, 'window', {
      value: {
        location: {
          origin: 'https://antiwalk.app',
          href: 'https://antiwalk.app/viagem/abcdefghijklmnopqrstuv',
        },
      },
      configurable: true,
      writable: true,
    });
    assert.equal(mapTilesAbsoluteUrl('map/df.pmtiles'), 'https://antiwalk.app/map/df.pmtiles');
    assert.equal(mapTilesAbsoluteUrl('/map/df.pmtiles'), 'https://antiwalk.app/map/df.pmtiles');
    assert.equal(mapTilesAbsoluteUrl('https://cdn.example/df.pmtiles'), 'https://cdn.example/df.pmtiles');
  } finally {
    if (prevWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
  }
});

test('render-mode enforces slow-3D TTL, clearSlow3D, WebGL2 check on full mode, and live prefers-reduced-motion', () => {
  const storage = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
    removeItem: (k: string) => { storage.delete(k); },
  };
  let reducedMotion = false;

  const prevWindow = globalThis.window;
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  Object.defineProperty(globalThis, 'localStorage', { value: mockLocalStorage, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', {
    value: {
      matchMedia: (query: string) => ({
        matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
      }),
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: { deviceMemory: 8, hardwareConcurrency: 8, connection: { saveData: false } },
    configurable: true,
    writable: true,
  });

  try {
    // Without WebGL2: even "full" returns false so SettingsPanel agrees with reality.
    resetRenderModeProbeCache();
    withMockDocument({ webgl2: false }, () => {
      assert.equal(resolveUses3D('full'), false);
      assert.equal(resolveUses3D('auto'), false);
      assert.equal(resolveUses3D('light'), false);
    });

    // With WebGL2:
    resetRenderModeProbeCache();
    withMockDocument({ webgl2: true }, () => {
      const t0 = 1_700_000_000_000;
      assert.equal(resolveUses3D('full', t0), true);
      assert.equal(resolveUses3D('auto', t0), true);

      // Slow-3D flag expires after SLOW_3D_TTL_MS (7 days).
      markSlow3D(t0);
      assert.equal(isMarkedSlow(t0 + 1000), true);
      assert.equal(resolveUses3D('auto', t0 + 1000), false);
      assert.equal(resolveUses3D('full', t0 + 1000), true);
      assert.equal(isMarkedSlow(t0 + SLOW_3D_TTL_MS + 1), false);
      assert.equal(resolveUses3D('auto', t0 + SLOW_3D_TTL_MS + 1), true);

      // clearSlow3D() resets immediately.
      markSlow3D(t0);
      assert.equal(isMarkedSlow(t0 + 10), true);
      clearSlow3D();
      assert.equal(isMarkedSlow(t0 + 10), false);

      // Legacy "1" value from older clients expires immediately instead of locking 3D forever.
      storage.set('antiwalk-slow-3d', '1');
      assert.equal(isMarkedSlow(t0), false);

      // prefers-reduced-motion is read dynamically, not frozen at initialization.
      assert.equal(deviceLooksCapable(), true);
      reducedMotion = true;
      assert.equal(deviceLooksCapable(), false);
      assert.equal(resolveUses3D('auto', t0), false);
      reducedMotion = false;
      assert.equal(deviceLooksCapable(), true);
      assert.equal(resolveUses3D('auto', t0), true);
    });

    // Sanity check on spatial validator export.
    assert.equal(isValidLngLat(-15.7942, -47.8822), true);
    assert.equal(isValidLngLat(0, 0), false);
  } finally {
    resetRenderModeProbeCache();
    if (prevWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
  }
});

test('createTransit3DLayer guards lost WebGL contexts and exposes idempotent cleanup', () => {
  const layer = createTransit3DLayer('test-3d-layer');
  assert.equal(layer.id, 'test-3d-layer');
  assert.equal(layer.type, 'custom');
  assert.equal(layer.renderingMode, '3d');

  // State updates before onAdd() are buffered cleanly without throwing.
  layer.setVehicles([
    { key: '0.110:1', lng: -47.88, lat: -15.79, heading: 90, color: '#ff8200', line: '0.110', destination: 'Plano Piloto' },
  ]);
  layer.setStops([
    { key: '0.110:10:0', lng: -47.88, lat: -15.79, heading: 90, name: 'Rodoviária' },
  ]);

  // render() exits cleanly if WebGL context is lost.
  const lostGl = { isContextLost: () => true } as unknown as WebGL2RenderingContext;
  layer.render(lostGl, {} as never);

  // releaseGPUResources() and onRemove() are idempotent.
  layer.releaseGPUResources();
  layer.releaseGPUResources();
  layer.onRemove?.({} as never, lostGl);
  layer.onRemove?.({} as never, lostGl);
});
