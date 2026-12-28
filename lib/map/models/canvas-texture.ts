// Shared CanvasTexture helpers for procedural 3D transit models.
import * as THREE from "three";

export type RoundRectRadius = number | readonly [number, number, number, number];

export interface AtlasRegion {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface CanvasTextureOptions {
  /** Shared textures are kept alive across template evictions and never disposed by disposeTemplate(). */
  shared?: boolean;
  anisotropy?: number;
}

export type TextRow = string | { readonly text: string; readonly font?: string; readonly color?: string };

export interface TextDrawOptions {
  color?: string;
  background?: string | null;
  font?: string;
  glow?: string | null;
}

export interface TextTextureOptions extends TextDrawOptions {
  width?: number;
  height?: number;
  shared?: boolean;
}

/**
 * Starts a rounded-rectangle subpath, falling back to quadratic curves on browsers
 * (older Safari / WebViews / headless mocks) that lack CanvasRenderingContext2D.roundRect.
 */
export function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: RoundRectRadius,
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, typeof radius === "number" ? radius : [...radius]);
    return;
  }

  const maxR = Math.max(0, Math.min(w / 2, h / 2));
  const clamp = (r: number) => Math.max(0, Math.min(r, maxR));
  const [tl, tr, br, bl] = typeof radius === "number"
    ? [clamp(radius), clamp(radius), clamp(radius), clamp(radius)]
    : [clamp(radius[0]), clamp(radius[1]), clamp(radius[2]), clamp(radius[3])];

  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

/** Marks a material or texture as a shared singleton that must not be disposed per template. */
export function markShared<T extends THREE.Material | THREE.Texture>(resource: T): T {
  resource.userData.shared = true;
  return resource;
}

/** Returns true when a material, texture, or geometry is marked as a shared singleton. */
export function isSharedResource(resource: { userData?: Record<string, unknown> } | null | undefined): boolean {
  return resource?.userData?.shared === true;
}

/**
 * Creates a CanvasTexture safely, returning null instead of throwing TypeError when
 * running outside a DOM or when canvas.getContext("2d") returns null under memory pressure.
 */
export function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  options: CanvasTextureOptions = {},
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  draw(ctx, width, height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = options.anisotropy ?? 4;
  if (options.shared) markShared(texture);
  return texture;
}

/** Draws centered, auto-shrunk text lines inside a target rectangle on an existing 2D context. */
export function drawTextInRect(
  ctx: CanvasRenderingContext2D,
  lines: TextRow | readonly TextRow[],
  rect: AtlasRegion,
  {
    color = "#2b2f33",
    background = null,
    font = "600 48px Arial, sans-serif",
    glow = null,
  }: TextDrawOptions = {},
): void {
  ctx.save();
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const rows = Array.isArray(lines) ? lines : [lines];
  const max = rect.w * 0.92;
  rows.forEach((row, index) => {
    const text = typeof row === "string" ? row : row.text;
    ctx.font = (typeof row === "object" && row.font) || font;
    const measured = ctx.measureText(text).width;
    ctx.save();
    ctx.translate(rect.x + rect.w / 2, rect.y + (rect.h * (index + 0.5)) / rows.length);
    if (measured > max && measured > 0) ctx.scale(max / measured, 1);
    if (glow) {
      ctx.shadowColor = glow;
      ctx.shadowBlur = 10;
    }
    ctx.fillStyle = (typeof row === "object" && row.color) || color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  });
  ctx.restore();
}

export function createTextTexture(
  lines: TextRow | readonly TextRow[],
  {
    width = 256,
    height = 128,
    color = "#2b2f33",
    background = null,
    font = "600 48px Arial, sans-serif",
    glow = null,
    shared = false,
  }: TextTextureOptions = {},
): THREE.CanvasTexture | null {
  return createCanvasTexture(
    width,
    height,
    (ctx, w, h) => {
      drawTextInRect(ctx, lines, { x: 0, y: 0, w, h }, { color, background, font, glow });
    },
    { shared },
  );
}

/** Creates a PlaneGeometry whose UVs sample a sub-rectangle of a shared CanvasTexture atlas. */
export function createAtlasPlaneGeometry(
  width: number,
  height: number,
  region: AtlasRegion,
  atlasWidth: number,
  atlasHeight: number,
): THREE.PlaneGeometry {
  const geometry = new THREE.PlaneGeometry(width, height);
  const uv = geometry.getAttribute("uv");
  const insetX = region.w > 2 ? 0.5 : 0;
  const insetY = region.h > 2 ? 0.5 : 0;
  const u0 = (region.x + insetX) / atlasWidth;
  const u1 = (region.x + region.w - insetX) / atlasWidth;
  const v0 = 1 - (region.y + region.h - insetY) / atlasHeight;
  const v1 = 1 - (region.y + insetY) / atlasHeight;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  }
  uv.needsUpdate = true;
  return geometry;
}
