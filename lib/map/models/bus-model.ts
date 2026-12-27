// Procedural low-poly model of a Distrito Federal city bus (STPC/DF livery).
// One geometry for every operator: only colors and texts change.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  createAtlasPlaneGeometry,
  createCanvasTexture,
  createTextTexture,
  drawRoundRect,
  drawTextInRect,
  markShared,
  type AtlasRegion,
} from "./canvas-texture.ts";

export interface OperatorConfig {
  readonly name: string;
  readonly area: number;
  readonly color: string;
  readonly body: string;
  readonly apiColor: string;
}

// Colors estimated from fleet photos; apiColor is what the transit API reports.
export const OPERATORS = {
  piracicabana: { name: "Piracicabana", area: 1, color: "#3fa535", body: "#f4f5f5", apiColor: "#449612" },
  pioneira: { name: "Pioneira", area: 2, color: "#ffd400", body: "#f4f5f5", apiColor: "#ffd200" },
  urbi: { name: "Urbi", area: 3, color: "#1e9de3", body: "#f4f5f5", apiColor: "#007eff" },
  marechal: { name: "Marechal", area: 4, color: "#f47c20", body: "#cfd2d4", apiColor: "#ff8200" },
  bsbus: { name: "BsBus", area: 5, color: "#a6ce39", body: "#f4f5f5", apiColor: "#bbff00" },
} as const satisfies Record<string, OperatorConfig>;

export type OperatorId = keyof typeof OPERATORS;

export interface BusOptions {
  operator?: string;
  line?: string;
  destination?: string;
  prefix?: string;
  plate?: string;
  leftDoors?: boolean;
  /** "framed" = separate panes with rubber gaskets; "flush" = continuous dark glazing. */
  windows?: "framed" | "flush";
  color?: string;
  name?: string;
  area?: number;
}

type BusSide = "right" | "left" | "front" | "rear";

const DEFAULT_PLATE = "ANT1W26";
const DEFAULT_PREFIX = "444031";

const L = 12.7; // length (m)
const W = 2.5; // width
const FLOOR = 0.32; // ground clearance
const BELT = 1.5; // bottom of the windows
const GLASS_TOP = 2.6;
const ROOF_TOP = 2.96;

// Constant non-textured materials hoisted outside createBus() and marked shared so
// every template reuses them and disposeTemplate() never frees them.
const SHARED_GLASS = markShared(new THREE.MeshStandardMaterial({ color: "#11161b", roughness: 0.12, metalness: 0.7 }));
const SHARED_WINDSHIELD = markShared(new THREE.MeshStandardMaterial({ color: "#3d4f5e", roughness: 0.06, metalness: 0.85 }));
const SHARED_DARK = markShared(new THREE.MeshStandardMaterial({ color: "#1b1e22", roughness: 0.7 }));
const SHARED_RUBBER = markShared(new THREE.MeshStandardMaterial({ color: "#131313", roughness: 0.9 }));
const SHARED_STEEL = markShared(new THREE.MeshStandardMaterial({ color: "#c9ccd0", roughness: 0.3, metalness: 0.8 }));
const SHARED_YELLOW = markShared(new THREE.MeshStandardMaterial({ color: "#f2c200", roughness: 0.6 }));
const SHARED_ROOF_UNIT = markShared(new THREE.MeshStandardMaterial({ color: "#e3e5e7", roughness: 0.58 }));
const SHARED_EMERGENCY_RED = markShared(new THREE.MeshStandardMaterial({ color: "#d31616", roughness: 0.6 }));
const SHARED_HEADLIGHT = markShared(new THREE.MeshStandardMaterial({ color: "#f6f8ff", emissive: "#fff6d6", emissiveIntensity: 0.9 }));
const SHARED_TAILLIGHT = markShared(new THREE.MeshStandardMaterial({ color: "#d31616", emissive: "#a00000", emissiveIntensity: 0.7 }));

// Single shared 512x512 decal atlas for all static markings across every bus template.
// Baking merges all static decals onto 1 draw call while allocating only 1 shared CanvasTexture globally.
const STATIC_ATLAS_W = 512;
const STATIC_ATLAS_H = 512;
const STATIC_REGIONS = {
  grille: { x: 8, y: 8, w: 256, h: 64 },
  plate: { x: 276, y: 8, w: 224, h: 72 },
  accessibility: { x: 8, y: 96, w: 80, h: 80 },
  arrowUp: { x: 100, y: 96, w: 60, h: 80 },
  arrowDown: { x: 172, y: 96, w: 60, h: 80 },
  entrada: { x: 244, y: 96, w: 160, h: 40 },
  saida: { x: 244, y: 144, w: 160, h: 40 },
  hatchPlain: { x: 8, y: 196, w: 224, h: 96 },
  hatchVent: { x: 248, y: 196, w: 248, h: 96 },
  prefix: { x: 8, y: 312, w: 256, h: 64 },
} as const satisfies Record<string, AtlasRegion>;

const LED_ATLAS_W = 512;
const LED_ATLAS_H = 160;
const LED_REGIONS = {
  front: { x: 0, y: 0, w: 512, h: 92 },
  line: { x: 0, y: 96, w: 512, h: 64 },
} as const satisfies Record<string, AtlasRegion>;

const OPERATOR_ATLAS_W = 512;
const OPERATOR_ATLAS_H = 256;
const OPERATOR_REGIONS = {
  side: { x: 4, y: 4, w: 504, h: 156 },
  rear: { x: 4, y: 168, w: 504, h: 84 },
} as const satisfies Record<string, AtlasRegion>;

function drawAccessibility(ctx: CanvasRenderingContext2D, r: AtlasRegion): void {
  ctx.save();
  ctx.translate(r.x, r.y);
  ctx.scale(r.w / 128, r.h / 128);
  ctx.fillStyle = "#1668c4";
  drawRoundRect(ctx, 4, 4, 120, 120, 14);
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.fillStyle = "#fff";
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.arc(58, 30, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(58, 44);
  ctx.lineTo(58, 72);
  ctx.lineTo(84, 72);
  ctx.lineTo(94, 100);
  ctx.moveTo(58, 56);
  ctx.lineTo(80, 56);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(54, 82, 22, Math.PI * 0.25, Math.PI * 1.45);
  ctx.stroke();
  ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, r: AtlasRegion, up: boolean): void {
  ctx.save();
  ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
  ctx.scale(r.w / 96, r.h / 128);
  if (!up) ctx.rotate(Math.PI);
  ctx.fillStyle = "#e3262b";
  ctx.beginPath();
  ctx.moveTo(0, -54);
  ctx.lineTo(40, -6);
  ctx.lineTo(16, -6);
  ctx.lineTo(16, 54);
  ctx.lineTo(-16, 54);
  ctx.lineTo(-16, -6);
  ctx.lineTo(-40, -6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawHatch(ctx: CanvasRenderingContext2D, r: AtlasRegion, vent: boolean): void {
  ctx.save();
  ctx.translate(r.x, r.y);
  ctx.strokeStyle = "rgba(60,66,72,0.55)";
  ctx.lineWidth = 3;
  drawRoundRect(ctx, 4, 4, r.w - 8, r.h - 8, 8);
  ctx.stroke();
  if (vent) {
    ctx.fillStyle = "rgba(25,28,32,0.9)";
    for (let y = 14; y < r.h - 12; y += 11) ctx.fillRect(14, y, r.w - 28, 5);
  } else {
    ctx.fillStyle = "rgba(60,66,72,0.7)";
    for (const x of [r.w * 0.25, r.w * 0.75]) {
      ctx.beginPath();
      ctx.arc(x, r.h - 14, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawGrille(ctx: CanvasRenderingContext2D, r: AtlasRegion): void {
  ctx.save();
  ctx.translate(r.x, r.y);
  ctx.fillStyle = "#1d2024";
  ctx.fillRect(0, 0, r.w, r.h);
  ctx.fillStyle = "#040505";
  for (let y = 8; y < r.h - 6; y += 10) {
    ctx.fillRect(6, y, 64, 4);
    ctx.fillRect(r.w - 70, y, 64, 4);
  }
  let row = 0;
  for (let y = 9; y < r.h - 5; y += 8, row++) {
    for (let x = 78 + (row % 2) * 4; x < r.w - 76; x += 8) {
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawPlate(ctx: CanvasRenderingContext2D, r: AtlasRegion, text: string): void {
  ctx.save();
  ctx.translate(r.x, r.y);
  ctx.scale(r.w / 400, r.h / 130);
  ctx.fillStyle = "#fff";
  drawRoundRect(ctx, 0, 0, 400, 130, 12);
  ctx.fill();
  ctx.fillStyle = "#1b3fa0";
  drawRoundRect(ctx, 0, 0, 400, 34, [12, 12, 0, 0]);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 22px Arial, sans-serif";
  ctx.fillText("BRASIL", 200, 18);
  ctx.fillStyle = "#111";
  ctx.font = "700 84px Arial, sans-serif";
  ctx.fillText(text, 200, 84);
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 4;
  drawRoundRect(ctx, 2, 2, 396, 126, 12);
  ctx.stroke();
  ctx.restore();
}

let sharedStaticDecalMaterial: THREE.MeshStandardMaterial | null = null;

function getSharedStaticDecalMaterial(): THREE.MeshStandardMaterial | null {
  if (sharedStaticDecalMaterial) return sharedStaticDecalMaterial;
  const texture = createCanvasTexture(
    STATIC_ATLAS_W,
    STATIC_ATLAS_H,
    (ctx) => {
      drawGrille(ctx, STATIC_REGIONS.grille);
      drawPlate(ctx, STATIC_REGIONS.plate, DEFAULT_PLATE);
      drawAccessibility(ctx, STATIC_REGIONS.accessibility);
      drawArrow(ctx, STATIC_REGIONS.arrowUp, true);
      drawArrow(ctx, STATIC_REGIONS.arrowDown, false);
      drawTextInRect(ctx, "ENTRADA", STATIC_REGIONS.entrada, { font: "700 26px Arial, sans-serif", color: "#f1f1f1" });
      drawTextInRect(ctx, "SAÍDA", STATIC_REGIONS.saida, { font: "700 26px Arial, sans-serif", color: "#f1f1f1" });
      drawHatch(ctx, STATIC_REGIONS.hatchPlain, false);
      drawHatch(ctx, STATIC_REGIONS.hatchVent, true);
      drawTextInRect(ctx, DEFAULT_PREFIX, STATIC_REGIONS.prefix, { font: "700 44px Arial, sans-serif", color: "#2b2f33" });
    },
    { shared: true },
  );
  if (!texture) return null;
  sharedStaticDecalMaterial = markShared(
    new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      roughness: 0.6,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  return sharedStaticDecalMaterial;
}

function createCustomPlateMaterial(plate: string): THREE.MeshStandardMaterial | null {
  const texture = createCanvasTexture(224, 72, (ctx, w, h) => {
    drawPlate(ctx, { x: 0, y: 0, w, h }, plate);
  });
  if (!texture) return null;
  return new THREE.MeshStandardMaterial({
    map: texture,
    transparent: true,
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

function createCustomPrefixMaterial(prefix: string): THREE.MeshStandardMaterial | null {
  const texture = createTextTexture(prefix, {
    width: 256,
    height: 64,
    font: "700 44px Arial, sans-serif",
  });
  if (!texture) return null;
  return new THREE.MeshStandardMaterial({
    map: texture,
    transparent: true,
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

function createLedMaterial(line: string, destination: string): THREE.MeshBasicMaterial | null {
  const ledStyle = { color: "#ffb21e", background: "#0b0b0b", glow: "#ff9a00" } as const;
  const frontText = destination ? `${line}  ${destination.toUpperCase()}` : line;
  const texture = createCanvasTexture(LED_ATLAS_W, LED_ATLAS_H, (ctx) => {
    drawTextInRect(ctx, frontText, LED_REGIONS.front, { font: "700 54px 'Courier New', monospace", ...ledStyle });
    drawTextInRect(ctx, line, LED_REGIONS.line, { font: "700 46px 'Courier New', monospace", ...ledStyle });
  });
  if (!texture) return null;
  return new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
}

function createOperatorMaterial(op: OperatorConfig): THREE.MeshStandardMaterial | null {
  const texture = createCanvasTexture(OPERATOR_ATLAS_W, OPERATOR_ATLAS_H, (ctx) => {
    drawTextInRect(
      ctx,
      [
        { text: `Área ${op.area}`, font: "500 56px Arial, sans-serif" },
        { text: op.name, font: "600 56px Arial, sans-serif" },
      ],
      OPERATOR_REGIONS.side,
    );
    drawTextInRect(ctx, op.name, OPERATOR_REGIONS.rear, { font: "600 54px Arial, sans-serif" });
  });
  if (!texture) return null;
  return new THREE.MeshStandardMaterial({
    map: texture,
    transparent: true,
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

// side: "right" (+z, door side), "left" (-z), "front" (+x), "rear" (-x)
function place(mesh: THREE.Mesh, side: BusSide, x: number, y: number, z: number): THREE.Mesh {
  mesh.position.set(x, y, z);
  if (side === "left") mesh.rotation.y = Math.PI;
  if (side === "front") mesh.rotation.y = Math.PI / 2;
  if (side === "rear") mesh.rotation.y = -Math.PI / 2;
  return mesh;
}

function isOperatorId(value: string): value is OperatorId {
  return Object.prototype.hasOwnProperty.call(OPERATORS, value);
}

/**
 * Procedural bus model facing +X, wheels resting on y = 0, origin at its center.
 */
export function createBus({
  operator = "marechal",
  line = "0.110",
  destination = "Rodoviária do Plano Piloto",
  prefix = DEFAULT_PREFIX,
  plate = DEFAULT_PLATE,
  leftDoors = false,
  windows = "framed",
  color,
  name,
  area,
}: BusOptions = {}): THREE.Group {
  const baseOp: OperatorConfig = isOperatorId(operator) ? OPERATORS[operator] : OPERATORS.marechal;
  const op: OperatorConfig = {
    ...baseOp,
    ...(color ? { color } : {}),
    ...(name ? { name } : {}),
    ...(area !== undefined ? { area } : {}),
  };

  const bus = new THREE.Group();
  bus.name = `bus-${operator}`;

  const paint = new THREE.MeshStandardMaterial({ color: op.body, roughness: 0.45, metalness: 0.15 });
  const accent = new THREE.MeshStandardMaterial({ color: op.color, roughness: 0.4, metalness: 0.1 });
  const staticDecalMaterial = getSharedStaticDecalMaterial();
  const ledMaterial = createLedMaterial(line, destination);
  const operatorMaterial = createOperatorMaterial(op);
  const customPlateMaterial = plate !== DEFAULT_PLATE ? createCustomPlateMaterial(plate) : null;
  const customPrefixMaterial = prefix !== DEFAULT_PREFIX ? createCustomPrefixMaterial(prefix) : null;

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    bus.add(mesh);
    return mesh;
  };

  const stickStatic = (region: AtlasRegion, width: number, height: number, side: BusSide, x: number, y: number, z: number) => {
    if (!staticDecalMaterial) return;
    const mesh = new THREE.Mesh(createAtlasPlaneGeometry(width, height, region, STATIC_ATLAS_W, STATIC_ATLAS_H), staticDecalMaterial);
    bus.add(place(mesh, side, x, y, z));
  };

  const stickAtlas = (
    material: THREE.Material | null,
    region: AtlasRegion,
    atlasW: number,
    atlasH: number,
    width: number,
    height: number,
    side: BusSide,
    x: number,
    y: number,
    z: number,
  ) => {
    if (!material) return;
    const mesh = new THREE.Mesh(createAtlasPlaneGeometry(width, height, region, atlasW, atlasH), material);
    bus.add(place(mesh, side, x, y, z));
  };

  const stickPlane = (material: THREE.Material | null, width: number, height: number, side: BusSide, x: number, y: number, z: number) => {
    if (!material) return;
    bus.add(place(new THREE.Mesh(new THREE.PlaneGeometry(width, height), material), side, x, y, z));
  };

  // --- Body: lower panels, glass band, roof ---
  add(new RoundedBoxGeometry(L, BELT - FLOOR, W, 4, 0.1), paint, 0, (BELT + FLOOR) / 2, 0);
  const framed = windows === "framed";
  add(new THREE.BoxGeometry(L - 0.06, GLASS_TOP - BELT + 0.1, W - 0.03), framed ? paint : SHARED_GLASS, 0, (GLASS_TOP + BELT) / 2, 0);
  add(new RoundedBoxGeometry(L, ROOF_TOP - GLASS_TOP + 0.08, W, 4, 0.13), accent, 0, (ROOF_TOP + GLASS_TOP) / 2 - 0.02, 0);
  add(new RoundedBoxGeometry(L - 1.0, 0.08, W - 0.5, 2, 0.03), paint, -0.2, ROOF_TOP + 0.01, 0);
  add(new RoundedBoxGeometry(2.7, 0.24, 1.75, 3, 0.08), SHARED_ROOF_UNIT, -0.6, ROOF_TOP + 0.15, 0);

  // Roof emergency exits, one near the front and one near the rear
  for (const x of [3.7, -4.0]) {
    add(new THREE.BoxGeometry(1.0, 0.05, 1.0), SHARED_DARK, x, ROOF_TOP + 0.06, 0);
    add(new RoundedBoxGeometry(0.88, 0.07, 0.88, 2, 0.03), SHARED_ROOF_UNIT, x, ROOF_TOP + 0.1, 0);
    add(new THREE.BoxGeometry(0.16, 0.04, 0.06), SHARED_EMERGENCY_RED, x, ROOF_TOP + 0.15, 0);
  }

  // --- Side windows ---
  const doorHalf = 0.61;
  const rightDoors = [L / 2 - 1.15, 0.35, -L / 2 + 1.55];
  const leftDoorXs = leftDoors ? [1.15] : [];
  const bays = (doors: readonly number[], from: number, to: number): [number, number][] => {
    const sorted = [...doors].sort((a, b) => a - b);
    const result: [number, number][] = [];
    let start = from;
    for (const x of sorted) {
      if (x - doorHalf - start > 0.55) result.push([start, x - doorHalf]);
      start = x + doorHalf;
    }
    if (to - start > 0.55) result.push([start, to]);
    return result;
  };
  const windowH = GLASS_TOP - BELT - 0.14;
  const windowY = (GLASS_TOP + BELT) / 2;
  const sideSpecs: readonly [number, readonly number[], number, number][] = [
    [1, rightDoors, -L / 2 + 0.22, L / 2 - 0.25],
    [-1, leftDoorXs, -L / 2 + 0.22, L / 2 - 0.16],
  ];
  for (const [sign, doors, from, to] of sideSpecs) {
    for (const [a, b] of bays(doors, from, to)) {
      if (!framed) {
        for (let x = a + 1.3; x < b - 0.4; x += 1.3) {
          add(new THREE.BoxGeometry(0.07, GLASS_TOP - BELT, 0.03), SHARED_DARK, x, windowY, sign * (W / 2 - 0.005));
        }
        continue;
      }
      const gap = 0.13;
      const count = Math.max(1, Math.round((b - a) / 1.45));
      const edge = count === 1 ? 0.08 : gap;
      const width = (b - a - gap * (count - 1) - edge * 2) / count;
      for (let i = 0; i < count; i++) {
        const x = a + edge + width / 2 + i * (width + gap);
        const z = sign * (W / 2 - 0.004);
        add(new RoundedBoxGeometry(width + 0.07, windowH + 0.07, 0.03, 2, 0.012), SHARED_RUBBER, x, windowY, z);
        add(new THREE.BoxGeometry(width, windowH, 0.03), SHARED_GLASS, x, windowY, z + sign * 0.006);
        add(new THREE.BoxGeometry(width, 0.035, 0.03), SHARED_RUBBER, x, windowY + windowH * 0.18, z + sign * 0.012);
        add(new THREE.BoxGeometry(0.03, windowH * 0.32, 0.03), SHARED_RUBBER, x, windowY + windowH * 0.34, z + sign * 0.012);
      }
    }
  }

  // --- Front ---
  const fx = L / 2;
  add(new RoundedBoxGeometry(0.2, 1.0, W + 0.02, 3, 0.08), accent, fx - 0.02, FLOOR + 0.62, 0);
  add(new RoundedBoxGeometry(0.22, 0.3, W - 0.1, 2, 0.06), SHARED_DARK, fx + 0.03, FLOOR + 0.2, 0);
  add(new THREE.BoxGeometry(0.06, 0.3, 1.5), SHARED_DARK, fx + 0.09, FLOOR + 0.78, 0);
  stickStatic(STATIC_REGIONS.grille, 1.44, 0.26, "front", fx + 0.123, FLOOR + 0.78, 0);
  if (customPlateMaterial) {
    stickPlane(customPlateMaterial, 0.4, 0.13, "front", fx + 0.143, FLOOR + 0.2, 0);
  } else {
    stickStatic(STATIC_REGIONS.plate, 0.4, 0.13, "front", fx + 0.143, FLOOR + 0.2, 0);
  }
  for (const z of [0.98, -0.98]) {
    add(new THREE.BoxGeometry(0.05, 0.2, 0.36), SHARED_HEADLIGHT, fx + 0.09, FLOOR + 0.78, z);
    add(new THREE.BoxGeometry(0.14, GLASS_TOP - BELT + 0.1, 0.14), accent, fx - 0.05, (GLASS_TOP + BELT) / 2, z * 1.21);
  }
  add(new THREE.BoxGeometry(0.05, GLASS_TOP - BELT - 0.1, W - 0.34), SHARED_WINDSHIELD, fx + 0.008, (GLASS_TOP + BELT) / 2 - 0.03, 0);
  add(new THREE.BoxGeometry(0.07, 0.06, W - 0.3), accent, fx + 0.01, GLASS_TOP - 0.03, 0);
  for (const z of [0.35, -0.45]) add(new THREE.BoxGeometry(0.03, 0.03, 0.75), SHARED_DARK, fx + 0.045, BELT + 0.12, z);
  // Destination sign
  add(new THREE.BoxGeometry(0.1, 0.36, W - 0.36), SHARED_DARK, fx + 0.02, GLASS_TOP + 0.17, 0);
  stickAtlas(ledMaterial, LED_REGIONS.front, LED_ATLAS_W, LED_ATLAS_H, W - 0.5, 0.3, "front", fx + 0.075, GLASS_TOP + 0.17, 0);
  // Mirrors
  for (const z of [1, -1]) {
    add(new THREE.BoxGeometry(0.35, 0.05, 0.05), SHARED_DARK, fx + 0.12, 2.42, z * (W / 2 + 0.08));
    add(new RoundedBoxGeometry(0.1, 0.5, 0.24, 2, 0.04), accent, fx + 0.3, 2.2, z * (W / 2 + 0.16));
  }

  // --- Rear ---
  const rx = -L / 2;
  add(new RoundedBoxGeometry(0.18, ROOF_TOP - FLOOR - 0.25, W + 0.02, 3, 0.08), accent, rx + 0.02, (ROOF_TOP + FLOOR) / 2 + 0.05, 0);
  add(new RoundedBoxGeometry(0.06, 1.85, W - 0.5, 2, 0.03), paint, rx - 0.07, 1.78, 0);
  add(new RoundedBoxGeometry(0.2, 0.28, W - 0.1, 2, 0.06), SHARED_DARK, rx - 0.03, FLOOR + 0.18, 0);
  for (const z of [1.13, -1.13]) add(new THREE.BoxGeometry(0.05, 0.9, 0.1), SHARED_TAILLIGHT, rx - 0.08, 1.35, z);
  stickAtlas(operatorMaterial, OPERATOR_REGIONS.rear, OPERATOR_ATLAS_W, OPERATOR_ATLAS_H, 0.95, 0.24, "rear", rx - 0.105, 1.75, 0.55);
  stickStatic(STATIC_REGIONS.accessibility, 0.24, 0.24, "rear", rx - 0.105, 1.42, 0.85);
  stickAtlas(ledMaterial, LED_REGIONS.line, LED_ATLAS_W, LED_ATLAS_H, 0.55, 0.27, "rear", rx - 0.105, 1.42, -0.62);
  stickStatic(STATIC_REGIONS.hatchVent, 1.9, 0.5, "rear", rx - 0.105, 0.98, 0);
  if (customPlateMaterial) {
    stickPlane(customPlateMaterial, 0.4, 0.13, "rear", rx - 0.133, FLOOR + 0.18, 0);
  } else {
    stickStatic(STATIC_REGIONS.plate, 0.4, 0.13, "rear", rx - 0.133, FLOOR + 0.18, 0);
  }

  // --- Doors: the front one boards, the two rear ones alight ---
  const addDoor = (x: number, side: "right" | "left", boarding: boolean) => {
    const sign = side === "right" ? 1 : -1;
    const dz = sign * (W / 2 + 0.012);
    add(new THREE.BoxGeometry(1.22, GLASS_TOP - FLOOR - 0.12, 0.05), SHARED_DARK, x, (GLASS_TOP + FLOOR) / 2, dz);
    add(new THREE.BoxGeometry(1.22, 0.07, 0.07), SHARED_YELLOW, x, FLOOR + 0.08, dz + sign * 0.01);
    for (const dx of [-0.29, 0.29]) {
      add(new THREE.BoxGeometry(0.5, 1.45, 0.02), SHARED_GLASS, x + dx, 1.62, dz + sign * 0.02);
      stickStatic(boarding ? STATIC_REGIONS.arrowUp : STATIC_REGIONS.arrowDown, 0.2, 0.27, side, x + dx, 0.62, dz + sign * 0.03);
    }
    stickStatic(boarding ? STATIC_REGIONS.entrada : STATIC_REGIONS.saida, 0.6, 0.15, side, x, GLASS_TOP + 0.02, dz + sign * 0.03);
  };
  [fx - 1.15, 0.35, rx + 1.55].forEach((x, index) => addDoor(x, "right", index === 0));
  if (leftDoors) addDoor(1.15, "left", false);

  // --- Wheels ---
  for (const x of [fx - 2.75, rx + 3.35]) {
    for (const z of [1, -1]) {
      const arch = new THREE.Mesh(new THREE.CircleGeometry(0.66, 20, 0, Math.PI), SHARED_DARK);
      bus.add(place(arch, z > 0 ? "right" : "left", x, 0.5, z * (W / 2 + 0.004)));
      const tire = add(new THREE.CylinderGeometry(0.5, 0.5, 0.34, 20), SHARED_RUBBER, x, 0.5, z * (W / 2 - 0.16));
      tire.rotation.x = Math.PI / 2;
      const hub = add(new THREE.CylinderGeometry(0.27, 0.27, 0.36, 16), SHARED_STEEL, x, 0.5, z * (W / 2 - 0.155));
      hub.rotation.x = Math.PI / 2;
    }
  }

  // --- Side lettering ---
  const z = W / 2 + 0.006;
  const infoY = 1.2;
  stickAtlas(operatorMaterial, OPERATOR_REGIONS.side, OPERATOR_ATLAS_W, OPERATOR_ATLAS_H, 1.05, 0.52, "right", 2.2, infoY, z);
  stickStatic(STATIC_REGIONS.accessibility, 0.28, 0.28, "right", -0.75, infoY, z);
  if (customPrefixMaterial) {
    stickPlane(customPrefixMaterial, 0.8, 0.2, "right", -1.7, infoY, z);
  } else {
    stickStatic(STATIC_REGIONS.prefix, 0.8, 0.2, "right", -1.7, infoY, z);
  }
  stickAtlas(operatorMaterial, OPERATOR_REGIONS.side, OPERATOR_ATLAS_W, OPERATOR_ATLAS_H, 1.05, 0.52, "left", leftDoors ? 4.9 : 1.7, infoY, -z);
  stickStatic(STATIC_REGIONS.accessibility, 0.28, 0.28, "left", leftDoors ? -0.05 : -1.5, infoY, -z);
  if (customPrefixMaterial) {
    stickPlane(customPrefixMaterial, 0.8, 0.2, "left", -4.9, infoY, -z);
  } else {
    stickStatic(STATIC_REGIONS.prefix, 0.8, 0.2, "left", -4.9, infoY, -z);
  }
  // Side LED sign next to the front door
  stickAtlas(ledMaterial, LED_REGIONS.line, LED_ATLAS_W, LED_ATLAS_H, 0.95, 0.3, "right", fx - 2.55, 2.36, z + 0.036);

  // --- Maintenance hatches and vents on the lower panels ---
  const hatches: readonly (readonly [side: "right" | "left", x: number, width: number, vent: boolean])[] = [
    ["right", 1.5, 0.9, false],
    ["right", 2.5, 0.6, true],
    ["right", -1.3, 1.6, false],
    ["left", 5.1, 1.2, false],
    ["left", -4.9, 1.7, true],
    ...(leftDoors
      ? ([["left", 2.38, 0.9, false], ["left", -1.2, 1.9, false]] as const)
      : ([["left", 2.1, 1.3, false], ["left", 0.4, 1.6, false], ["left", -1.4, 1.5, false]] as const)),
  ];
  for (const [side, x, width, vent] of hatches) {
    stickStatic(vent ? STATIC_REGIONS.hatchVent : STATIC_REGIONS.hatchPlain, width, 0.46, side, x, 0.6, (side === "right" ? 1 : -1) * z);
  }

  bus.userData = { operator, leftDoors, length: L, width: W, height: ROOF_TOP + 0.27 };
  return bus;
}
