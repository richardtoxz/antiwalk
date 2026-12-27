// MapLibre custom layer that draws the procedural 3D buses and stops with three.js.
// Loaded on demand, only when the full (3D) mode is active.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from "maplibre-gl";
import { createBus, OPERATORS, type OperatorConfig, type OperatorId } from "./models/bus-model.ts";
import { isSharedResource } from "./models/canvas-texture.ts";
import { createStop, DEFAULT_STOP_TYPE } from "./models/stop-model.ts";

export interface Vehicle3D {
  key: string;
  lng: number;
  lat: number;
  heading: number;
  color: string;
  line: string;
  destination?: string;
}

export interface Stop3D {
  key: string;
  lng: number;
  lat: number;
  /** Travel direction of the bus at the stop. */
  heading: number;
  name: string;
}

export interface Transit3DLayer extends CustomLayerInterface {
  setVehicles(vehicles: Vehicle3D[]): void;
  setStops(stops: Stop3D[]): void;
  releaseGPUResources(): void;
}

/** Zoom from which the 3D stops appear; below it they would be a few pixels wide. */
export const STOPS_3D_MIN_ZOOM = 15;
export const MAX_BUS_TEMPLATES = 24;
export const MAX_STOP_TEMPLATES = 80;

const RAD = Math.PI / 180;
const EARTH_CIRCUMFERENCE_M = 40075016.686;
/** Length of the bus model, in meters. */
const BUS_LENGTH_M = 12.7;
/** Shortest the bus may look on screen, in CSS pixels. */
const BUS_MIN_SCREEN_PX = 52;
/** Scale when zoomed in close: slightly larger than life, like ride-hailing apps draw cars. */
const BUS_MIN_SCALE = 1.6;

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const ROTATION_X_90 = new THREE.Matrix4().makeRotationX(Math.PI / 2);

function operatorFor(color: string): OperatorId | undefined {
  const target = color.toLowerCase();
  const entries = Object.entries(OPERATORS) as [OperatorId, OperatorConfig][];
  return entries.find(([, op]) => op.apiColor.toLowerCase() === target)?.[0];
}

/**
 * Merges a model's meshes into one mesh per material and disposes the original
 * unmerged geometries so a bus costs ~15 draw calls instead of ~150 without leaking buffers.
 */
export function bake(group: THREE.Object3D): THREE.Group {
  group.updateMatrixWorld(true);
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const sourceGeometries = new Set<THREE.BufferGeometry>();

  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    sourceGeometries.add(object.geometry);
    const geometry = (object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone()).applyMatrix4(object.matrixWorld);
    for (const name of Object.keys(geometry.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv") geometry.deleteAttribute(name);
    }
    const list = buckets.get(object.material) ?? [];
    list.push(geometry);
    buckets.set(object.material, list);
  });

  const baked = new THREE.Group();
  for (const [material, geometries] of buckets) {
    const merged = mergeGeometries(geometries, false);
    geometries.forEach((g) => g.dispose());
    if (merged) baked.add(new THREE.Mesh(merged, material));
  }
  for (const geometry of sourceGeometries) {
    geometry.dispose();
  }
  return baked;
}

function getMaterialMap(material: THREE.Material): THREE.Texture | null {
  if ("map" in material && material.map instanceof THREE.Texture) {
    return material.map;
  }
  return null;
}

/**
 * Disposes only template-owned geometries, materials, and textures, leaving
 * globally shared singletons (userData.shared === true) intact for other templates.
 */
export function disposeTemplate(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (!geometries.has(object.geometry)) {
      geometries.add(object.geometry);
      object.geometry.dispose();
    }
    const list = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of list) {
      if (materials.has(material)) continue;
      materials.add(material);
      if (isSharedResource(material)) continue;
      const map = getMaterialMap(material);
      if (map && !textures.has(map) && !isSharedResource(map)) {
        textures.add(map);
        map.dispose();
      }
      material.dispose();
    }
  });
}

function touchLru<K, V>(cache: Map<K, V>, key: K, value: V): void {
  cache.delete(key);
  cache.set(key, value);
}

function evictUnusedTemplates(
  cache: Map<string, THREE.Group>,
  maxSize: number,
  active: ReadonlySet<THREE.Group>,
  keep?: THREE.Group,
): void {
  if (cache.size <= maxSize) return;
  for (const [key, template] of cache) {
    if (cache.size <= maxSize) break;
    if (template === keep || active.has(template)) continue;
    cache.delete(key);
    disposeTemplate(template);
  }
}

export function createTransit3DLayer(id: string): Transit3DLayer {
  let map: MapLibreMap | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let sunLight: THREE.DirectionalLight | null = null;
  let canvasClientWidth = 360;
  let needsReinit = false;
  let stopsVisible = false;

  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const busTemplates = new Map<string, THREE.Group>();
  const stopTemplates = new Map<string, THREE.Group>();
  const buses = new Map<string, { object: THREE.Group; template: THREE.Group; data: Vehicle3D }>();
  const stops = new Map<string, { object: THREE.Group; template: THREE.Group; data: Stop3D }>();
  // Stored across detach/context-loss so onAdd() and webglcontextrestored re-hydrate immediately.
  let vehicleData = new Map<string, Vehicle3D>();
  let stopData: Stop3D[] = [];

  // Reused scratch objects eliminate per-frame allocations inside place() and render().
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchLocal = new THREE.Matrix4();
  const scratchProj = new THREE.Matrix4();
  const scratchLngLat: { lng: number; lat: number } = { lng: 0, lat: 0 };

  const ensureLights = () => {
    if (!hemiLight) {
      hemiLight = new THREE.HemisphereLight(0xffffff, 0x8a8478, 2.2);
    }
    if (!hemiLight.parent) scene.add(hemiLight);
    if (!sunLight) {
      sunLight = new THREE.DirectionalLight(0xfff4e0, 1.8);
      sunLight.position.set(0.4, 1, 0.3);
    }
    if (!sunLight.parent) scene.add(sunLight);
  };

  const activeBusTemplates = () => {
    const active = new Set<THREE.Group>();
    for (const entry of buses.values()) active.add(entry.template);
    return active;
  };

  const activeStopTemplates = () => {
    const active = new Set<THREE.Group>();
    for (const entry of stops.values()) active.add(entry.template);
    return active;
  };

  const busTemplate = (vehicle: Vehicle3D): THREE.Group => {
    const key = `${vehicle.color}|${vehicle.line}|${vehicle.destination ?? ""}`;
    let template = busTemplates.get(key);
    if (template) {
      touchLru(busTemplates, key, template);
      return template;
    }
    const operator = operatorFor(vehicle.color);
    template = bake(createBus({
      operator: operator ?? "marechal",
      color: operator ? undefined : vehicle.color,
      name: operator ? undefined : "Ônibus DF",
      line: vehicle.line,
      destination: vehicle.destination ?? "",
    }));
    busTemplates.set(key, template);
    evictUnusedTemplates(busTemplates, MAX_BUS_TEMPLATES, activeBusTemplates(), template);
    return template;
  };

  const stopTemplate = (stop: Stop3D): THREE.Group => {
    let template = stopTemplates.get(stop.name);
    if (template) {
      touchLru(stopTemplates, stop.name, template);
      return template;
    }
    template = bake(createStop({ type: DEFAULT_STOP_TYPE, name: stop.name }));
    stopTemplates.set(stop.name, template);
    evictUnusedTemplates(stopTemplates, MAX_STOP_TEMPLATES, activeStopTemplates(), template);
    return template;
  };

  const syncVehicles = () => {
    if (!renderer) return;
    for (const [key, entry] of buses) {
      if (!vehicleData.has(key)) {
        scene.remove(entry.object);
        buses.delete(key);
      }
    }
    for (const vehicle of vehicleData.values()) {
      const entry = buses.get(vehicle.key);
      const template = busTemplate(vehicle);
      if (entry && entry.template === template) {
        entry.data = vehicle;
        continue;
      }
      if (entry) scene.remove(entry.object);
      const object = template.clone();
      object.matrixAutoUpdate = false;
      scene.add(object);
      buses.set(vehicle.key, { object, template, data: vehicle });
    }
    evictUnusedTemplates(busTemplates, MAX_BUS_TEMPLATES, activeBusTemplates());
  };

  const syncStops = () => {
    if (!renderer) return;
    const zoom = map?.getZoom() ?? 0;
    stopsVisible = zoom >= STOPS_3D_MIN_ZOOM;
    const wanted = stopsVisible ? stopData : [];
    const keep = new Set(wanted.map((s) => s.key));
    for (const [key, entry] of stops) {
      if (!keep.has(key)) {
        scene.remove(entry.object);
        stops.delete(key);
      }
    }
    for (const stop of wanted) {
      const entry = stops.get(stop.key);
      const template = stopTemplate(stop);
      if (entry && entry.template === template) {
        entry.data = stop;
        continue;
      }
      if (entry) scene.remove(entry.object);
      const object = template.clone();
      object.matrixAutoUpdate = false;
      scene.add(object);
      stops.set(stop.key, { object, template, data: stop });
    }
    evictUnusedTemplates(stopTemplates, MAX_STOP_TEMPLATES, activeStopTemplates());
  };

  const onZoom = () => {
    const shouldShow = (map?.getZoom() ?? 0) >= STOPS_3D_MIN_ZOOM;
    if (shouldShow !== stopsVisible) {
      syncStops();
      map?.triggerRepaint();
    }
  };

  const updateCanvasWidth = () => {
    const width = map?.getCanvas().clientWidth ?? 0;
    if (width > 0) canvasClientWidth = width;
  };

  const releaseGPUResources = () => {
    for (const template of busTemplates.values()) disposeTemplate(template);
    for (const template of stopTemplates.values()) disposeTemplate(template);
    busTemplates.clear();
    stopTemplates.clear();
    buses.clear();
    stops.clear();
    stopsVisible = false;
    hemiLight?.dispose();
    hemiLight = null;
    sunLight?.dispose();
    sunLight = null;
    scene.clear();
    renderer?.dispose();
    renderer = null;
  };

  const initRenderer = (mapInstance: MapLibreMap, gl: WebGL2RenderingContext) => {
    releaseGPUResources();
    if (gl.isContextLost()) {
      needsReinit = true;
      return;
    }
    renderer = new THREE.WebGLRenderer({ canvas: mapInstance.getCanvas(), context: gl });
    renderer.autoClear = false;
    needsReinit = false;
    ensureLights();
    syncVehicles();
    syncStops();
  };

  const onContextLost = () => {
    releaseGPUResources();
    needsReinit = true;
  };

  const onContextRestored = () => {
    needsReinit = true;
    map?.triggerRepaint();
  };

  const detachMapListeners = (target: MapLibreMap | null) => {
    if (!target) return;
    target.off("zoomend", syncStops);
    target.off("zoom", onZoom);
    target.off("resize", updateCanvasWidth);
    target.off("webglcontextlost", onContextLost);
    target.off("webglcontextrestored", onContextRestored);
  };

  const place = (
    object: THREE.Object3D,
    lng: number,
    lat: number,
    origin: MercatorCoordinate,
    meter: number,
    rotation: number,
    scale: number,
    offsetX = 0,
    offsetZ = 0,
  ) => {
    scratchLngLat.lng = lng;
    scratchLngLat.lat = lat;
    const point = MercatorCoordinate.fromLngLat(scratchLngLat, 0);
    const east = (point.x - origin.x) / meter + offsetX;
    const south = (point.y - origin.y) / meter + offsetZ;
    scratchPos.set(east, 0, south);
    scratchQuat.setFromAxisAngle(UP_AXIS, rotation);
    scratchScale.set(scale, scale, scale);
    object.matrix.compose(scratchPos, scratchQuat, scratchScale);
  };

  return {
    id,
    type: "custom",
    renderingMode: "3d",

    onAdd(mapInstance, gl) {
      if (map) detachMapListeners(map);
      map = mapInstance;
      updateCanvasWidth();
      initRenderer(mapInstance, gl);
      mapInstance.on("zoomend", syncStops);
      mapInstance.on("zoom", onZoom);
      mapInstance.on("resize", updateCanvasWidth);
      mapInstance.on("webglcontextlost", onContextLost);
      mapInstance.on("webglcontextrestored", onContextRestored);
    },

    releaseGPUResources,

    onRemove() {
      detachMapListeners(map);
      releaseGPUResources();
      map = null;
    },

    setVehicles(vehicles) {
      const next = new Map<string, Vehicle3D>();
      for (const vehicle of vehicles) next.set(vehicle.key, vehicle);
      vehicleData = next;
      if (renderer) {
        syncVehicles();
        map?.triggerRepaint();
      }
    },

    setStops(next) {
      stopData = next;
      if (renderer) {
        syncStops();
        map?.triggerRepaint();
      }
    },

    render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
      if (!map || gl.isContextLost()) return;
      if (!renderer || needsReinit) {
        initRenderer(map, gl);
      }
      if (!renderer) return;

      // A local origin at the map center keeps the coordinates in meters, avoiding float jitter.
      const center = map.getCenter();
      const origin = MercatorCoordinate.fromLngLat(center, 0);
      const meter = origin.meterInMercatorCoordinateUnits();
      const zoom = map.getZoom();
      // A bus is never shorter than BUS_MIN_SCREEN_PX on screen, so it is easy to spot from afar;
      // up close it settles at a little above life size.
      const metersPerPixel = (EARTH_CIRCUMFERENCE_M * Math.cos(center.lat * RAD)) / (512 * Math.pow(2, zoom));
      const minScreenPx = Math.min(BUS_MIN_SCREEN_PX, Math.max(36, canvasClientWidth * 0.12));
      const exaggeration = Math.max(BUS_MIN_SCALE, (minScreenPx * metersPerPixel) / BUS_LENGTH_M);

      for (const { object, data } of buses.values()) {
        place(object, data.lng, data.lat, origin, meter, (90 - data.heading) * RAD, exaggeration);
      }
      for (const { object, data } of stops.values()) {
        // The shelter sits on the curb to the right of travel and faces the street.
        const right = (data.heading + 90) * RAD;
        const facing = data.heading - 90;
        place(object, data.lng, data.lat, origin, meter, (180 - facing) * RAD, 1.3, Math.sin(right) * 8, -Math.cos(right) * 8);
      }

      scratchLocal.makeTranslation(origin.x, origin.y, origin.z);
      scratchScale.set(meter, -meter, meter);
      scratchLocal.scale(scratchScale);
      scratchLocal.multiply(ROTATION_X_90);
      scratchProj.fromArray(args.defaultProjectionData.mainMatrix);
      camera.projectionMatrix.multiplyMatrices(scratchProj, scratchLocal);
      renderer.resetState();
      renderer.render(scene, camera);
    },
  };
}
