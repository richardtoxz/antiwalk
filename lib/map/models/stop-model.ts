// Procedural low-poly models of Distrito Federal bus stops.
// Every stop faces +Z (the street) and is centered on the origin, standing on y = 0.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { createCanvasTexture, drawRoundRect, markShared } from "./canvas-texture.ts";

export const STOP_TYPES = {
  concrete: { label: "Concreto" }, // precast "Tipo C": the most common shelter in the DF
  glass: { label: "Metal e vidro" },
  reduced: { label: "Reduzido" }, // narrow metal and glass shelter for tight sidewalks
  pole: { label: "Sem abrigo" },
} as const;

export type StopType = keyof typeof STOP_TYPES;

// Used for every stop until per-stop shelter data exists.
export const DEFAULT_STOP_TYPE: StopType = "concrete";

export interface StopOptions {
  type?: StopType;
  name?: string;
}

// Constant materials hoisted outside createStop() and marked shared so disposeTemplate() keeps them alive.
const SHARED_CONCRETE = markShared(new THREE.MeshStandardMaterial({ color: "#c4c2bb", roughness: 0.95 }));
const SHARED_CONCRETE_DARK = markShared(new THREE.MeshStandardMaterial({ color: "#a9a79f", roughness: 1 }));
const SHARED_METAL = markShared(new THREE.MeshStandardMaterial({ color: "#4a5158", roughness: 0.45, metalness: 0.7 }));
const SHARED_GLASS = markShared(new THREE.MeshStandardMaterial({ color: "#a8d8ea", roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.32, side: THREE.DoubleSide }));
const SHARED_ROOF_SHEET = markShared(new THREE.MeshStandardMaterial({ color: "#dfe7ec", roughness: 0.3, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
const SHARED_WOOD = markShared(new THREE.MeshStandardMaterial({ color: "#8a6a48", roughness: 0.8 }));
const SHARED_RED = markShared(new THREE.MeshStandardMaterial({ color: "#c8372d", roughness: 0.9 }));
const SHARED_BLUE = markShared(new THREE.MeshStandardMaterial({ color: "#2a6fd0", roughness: 0.9 }));
const SHARED_AD_PANEL = markShared(new THREE.MeshStandardMaterial({ color: "#f3d37a", emissive: "#5a4a10", emissiveIntensity: 0.4 }));

let sharedBusSignMaterial: THREE.MeshStandardMaterial | null = null;

function getSharedBusSignMaterial(): THREE.MeshStandardMaterial | null {
  if (sharedBusSignMaterial) return sharedBusSignMaterial;
  const texture = createCanvasTexture(
    128,
    128,
    (ctx) => {
      ctx.scale(0.5, 0.5);
      ctx.fillStyle = "#1668c4";
      drawRoundRect(ctx, 0, 0, 256, 256, 28);
      ctx.fill();
      ctx.fillStyle = "#fff";
      drawRoundRect(ctx, 58, 44, 140, 150, 22);
      ctx.fill();
      ctx.fillStyle = "#1668c4";
      drawRoundRect(ctx, 74, 62, 108, 62, 8);
      ctx.fill();
      for (const x of [86, 170]) {
        ctx.beginPath();
        ctx.arc(x, 160, 11, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#fff";
      for (const x of [70, 158]) ctx.fillRect(x, 190, 28, 24);
    },
    { shared: true },
  );
  if (!texture) return null;
  sharedBusSignMaterial = markShared(new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5 }));
  return sharedBusSignMaterial;
}

function createStopNameMaterial(name: string): THREE.MeshStandardMaterial | null {
  const texture = createCanvasTexture(512, 112, (ctx, w, h) => {
    ctx.fillStyle = "#ffffff";
    drawRoundRect(ctx, 0, 0, w, h, 12);
    ctx.fill();
    ctx.fillStyle = "#1b2630";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 44px Arial, sans-serif";
    const measured = ctx.measureText(name).width;
    ctx.translate(w / 2, h / 2);
    if (measured > w * 0.92 && measured > 0) ctx.scale((w * 0.92) / measured, 1);
    ctx.fillText(name, 0, 0);
  });
  if (!texture) return null;
  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6 });
}

export function createStop({ type = DEFAULT_STOP_TYPE, name = "Parada" }: StopOptions = {}): THREE.Group {
  const stop = new THREE.Group();
  stop.name = `stop-${type}`;

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    stop.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh =>
    add(new THREE.BoxGeometry(w, h, d), material, x, y, z);

  // Sidewalk pad with the tactile boarding strip seen on the newer stops.
  const pad = (width: number, depth: number) => {
    box(width, 0.1, depth, SHARED_CONCRETE_DARK, 0, 0.05, 0);
    box(width - 0.6, 0.012, 0.35, SHARED_RED, 0, 0.107, depth / 2 - 0.3);
    box(0.5, 0.014, 0.5, SHARED_BLUE, width / 2 - 0.9, 0.108, depth / 2 - 0.3);
  };

  // Stop sign: pole, global shared bus pictogram, and a single front/back stop-name texture.
  const sign = (x: number, z: number) => {
    add(new THREE.CylinderGeometry(0.04, 0.04, 2.9, 10), SHARED_METAL, x, 1.45, z);
    const busSignMaterial = getSharedBusSignMaterial();
    const nameMaterial = createStopNameMaterial(name);
    for (const side of [1, -1] as const) {
      if (busSignMaterial) {
        const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), busSignMaterial);
        plate.position.set(x, 2.6, z + side * 0.045);
        if (side < 0) plate.rotation.y = Math.PI;
        stop.add(plate);
      }
      if (nameMaterial) {
        const label = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.2), nameMaterial);
        label.position.set(x, 2.2, z + side * 0.045);
        if (side < 0) label.rotation.y = Math.PI;
        stop.add(label);
      }
    }
    box(0.52, 0.52, 0.03, SHARED_METAL, x, 2.6, z);
    box(0.97, 0.22, 0.03, SHARED_METAL, x, 2.2, z);
  };

  if (type === "concrete") {
    const w = 4.0;
    pad(6.6, 2.6);
    box(w, 2.27, 0.14, SHARED_CONCRETE, 0, 0.1 + 1.135, -0.85);
    for (const x of [-w / 2 + 0.07, w / 2 - 0.07]) {
      box(0.14, 2.25, 1.5, SHARED_CONCRETE, x, 0.1 + 1.125, -0.17);
    }
    add(new RoundedBoxGeometry(w + 0.7, 0.16, 2.5, 2, 0.04), SHARED_CONCRETE, 0, 2.45, 0.05);
    box(w + 0.7, 0.1, 0.06, SHARED_CONCRETE_DARK, 0, 2.36, 1.27);
    box(w - 0.6, 0.1, 0.45, SHARED_CONCRETE, 0, 0.55, -0.5);
    for (const x of [-1.2, 1.2]) box(0.14, 0.45, 0.4, SHARED_CONCRETE, x, 0.325, -0.5);
    sign(w / 2 + 1.0, 0.75);
  } else if (type === "glass") {
    const w = 4.0;
    pad(6.6, 2.4);
    for (const x of [-w / 2, w / 2]) for (const z of [-0.8, 0.45]) box(0.08, 2.45, 0.08, SHARED_METAL, x, 0.1 + 1.225, z);
    box(0.08, 2.45, 0.08, SHARED_METAL, 0, 0.1 + 1.225, -0.8);
    for (const x of [-w / 4, w / 4]) box(w / 2 - 0.14, 1.9, 0.02, SHARED_GLASS, x, 1.25, -0.8);
    box(w, 0.06, 0.06, SHARED_METAL, 0, 0.3, -0.8);
    box(w, 0.06, 0.06, SHARED_METAL, 0, 2.2, -0.8);
    box(0.02, 1.9, 1.15, SHARED_GLASS, -w / 2, 1.25, -0.17);
    box(0.1, 1.9, 1.2, SHARED_METAL, w / 2, 1.25, -0.17);
    box(0.02, 1.7, 1.05, SHARED_AD_PANEL, w / 2 - 0.06, 1.25, -0.17);
    const roof = box(w + 0.5, 0.05, 2.1, SHARED_ROOF_SHEET, 0, 2.6, -0.05);
    roof.rotation.x = 0.07;
    for (const x of [-w / 2, 0, w / 2]) {
      const rafter = box(0.07, 0.07, 2.1, SHARED_METAL, x, 2.56, -0.05);
      rafter.rotation.x = 0.07;
    }
    for (const z of [-0.62, -0.5, -0.38]) box(w - 1.0, 0.04, 0.09, SHARED_WOOD, 0, 0.58, z);
    for (const x of [-1.3, 1.3]) box(0.06, 0.48, 0.4, SHARED_METAL, x, 0.34, -0.5);
    sign(w / 2 + 1.0, 0.7);
  } else if (type === "reduced") {
    const w = 2.2;
    pad(4.6, 1.8);
    for (const x of [-w / 2, w / 2]) {
      box(0.09, 2.5, 0.09, SHARED_METAL, x, 0.1 + 1.25, -0.5);
      const arm = box(0.07, 0.07, 1.2, SHARED_METAL, x, 2.56, 0.02);
      arm.rotation.x = 0.1;
    }
    box(w - 0.1, 1.8, 0.02, SHARED_GLASS, 0, 1.3, -0.5);
    box(w, 0.06, 0.06, SHARED_METAL, 0, 0.4, -0.5);
    box(w, 0.06, 0.06, SHARED_METAL, 0, 2.2, -0.5);
    const roof = box(w + 0.4, 0.05, 1.3, SHARED_ROOF_SHEET, 0, 2.62, 0.02);
    roof.rotation.x = 0.1;
    box(w - 0.3, 0.07, 0.18, SHARED_METAL, 0, 0.85, -0.32);
    for (const x of [-0.8, 0.8]) box(0.05, 0.05, 0.2, SHARED_METAL, x, 0.85, -0.42);
    sign(w / 2 + 0.95, 0.45);
  } else {
    pad(2.4, 1.6);
    sign(0, 0);
  }

  stop.userData = { type };
  return stop;
}
