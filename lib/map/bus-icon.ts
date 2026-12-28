// Top view of a bus, drawn once per operator color and registered as a map image.
// The front points up, so the icon rotates with the vehicle heading (0 = north).

export const BUS_ICON_PREFIX = "bus-top:";
const PIXEL_RATIO = 2;
const DEFAULT_BUS_COLOR = "#F5A300";
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC_COLOR = /^(?:rgba?|hsla?)\(\s*[\d.%+\-,\s/]+\)$/i;

export function busIconId(color: string): string {
  return `${BUS_ICON_PREFIX}${color}`;
}

/** Validates an operator color string before painting so invalid colors never silently turn black. */
export function normalizeBusColor(color: string): string {
  const trimmed = typeof color === "string" ? color.trim() : "";
  if (!trimmed || trimmed.toLowerCase() === "transparent") return DEFAULT_BUS_COLOR;
  if (typeof CSS !== "undefined" && typeof CSS.supports === "function") {
    return CSS.supports("color", trimmed) ? trimmed : DEFAULT_BUS_COLOR;
  }
  if (HEX_COLOR.test(trimmed) || FUNC_COLOR.test(trimmed)) return trimmed;
  return DEFAULT_BUS_COLOR;
}

function drawRoundedPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function drawBusIcon(color: string): { width: number; height: number; data: Uint8ClampedArray; pixelRatio: number } | null {
  if (typeof document === "undefined") return null;
  const width = 22 * PIXEL_RATIO;
  const height = 46 * PIXEL_RATIO;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(PIXEL_RATIO, PIXEL_RATIO);

  const safeColor = normalizeBusColor(color);

  // Dark outline keeps the bus visible on light and dark maps.
  drawRoundedPath(ctx, 1, 1, 20, 44, 5);
  ctx.fillStyle = "rgba(0, 0, 0, 0.85)";
  ctx.fill();
  // Body in the validated operator color.
  drawRoundedPath(ctx, 2.5, 2.5, 17, 41, 4);
  ctx.fillStyle = safeColor;
  ctx.fill();
  // Windshield at the front.
  drawRoundedPath(ctx, 4, 3.5, 14, 5, 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
  ctx.fill();
  // Roof air-conditioning unit.
  drawRoundedPath(ctx, 6, 17, 10, 11, 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.fill();
  // Rear window.
  drawRoundedPath(ctx, 5, 39.5, 12, 2.5, 1);
  ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
  ctx.fill();

  const image = ctx.getImageData(0, 0, width, height);
  return { width, height, data: image.data, pixelRatio: PIXEL_RATIO };
}
