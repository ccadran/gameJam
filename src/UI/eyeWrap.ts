import { degToRad, lerp, smoothstep } from "three/src/math/MathUtils.js";

export const EYE_WRAP_DEFAULTS = {
  holes: 0.3,
  proximity: 1,
  contactStart: 0.46,
  entryAngle: 37,
  entryHeight: 0.72,
  approachOpacity: 1,
  closeDuration: 0.35,
  releaseDuration: 0.39,
};

export function createEyeWrapPose() {
  return {
    press: 0,
    roundness: 1,
    opacity: 1,
    angle: 0,
    centerX: 0,
    centerY: 0,
    width: 0,
    height: 0,
  };
}

export function measureEyeWrap(
  progress: number,
  viewRatio: number,
  settings: typeof EYE_WRAP_DEFAULTS,
  pose: ReturnType<typeof createEyeWrapPose>
): void {
  const lift = smoothstep(progress, 0, 0.78);
  const contact = settings.contactStart;
  const press = smoothstep(progress, contact, 1);
  const roundness = 1 - press;
  const opacity = lerp(settings.approachOpacity, 1, press);
  const angle = degToRad(settings.entryAngle) * roundness;
  const lowerOffset = 0.16 * roundness;
  const centerX =
    lerp(-0.2, 0.26, lift) - (Math.sin(angle) * lowerOffset) / viewRatio;
  const centerY =
    0.5 + settings.entryHeight * (1 - lift) + Math.cos(angle) * lowerOffset;
  const contactCoverage = 1 + (settings.proximity - 0.75) * 0.26;
  const width = lerp(0.43 / Math.max(1, viewRatio), contactCoverage, press);
  const height = lerp(0.64, contactCoverage, press);

  pose.press = press;
  pose.roundness = roundness;
  pose.opacity = opacity;
  pose.angle = angle;
  pose.centerX = centerX;
  pose.centerY = centerY;
  pose.width = width;
  pose.height = height;
}

export function drawEyeWrap(
  cloth: HTMLElement,
  pose: ReturnType<typeof createEyeWrapPose>
): void {
  const { centerX, centerY, angle, roundness, opacity, width, height } = pose;
  cloth.style.setProperty("--left", `${centerX * 100}%`);
  cloth.style.setProperty("--top", `${centerY * 100}%`);
  cloth.style.setProperty("--angle", `${angle}rad`);
  cloth.style.setProperty("--rounding", `${45 * roundness}%`);
  cloth.style.setProperty("--wrap-opacity", String(opacity));
  cloth.style.setProperty("--wrap-x", String(width));
  cloth.style.setProperty("--wrap-y", String(height));
}

export function setEyeWrapTextures(
  cloth: HTMLElement,
  burlap: HTMLCanvasElement,
  rightBurlap: HTMLCanvasElement
): void {
  cloth.style.setProperty("--burlap", `url("${burlap.toDataURL()}")`);
  cloth.style.setProperty(
    "--right-burlap",
    `url("${rightBurlap.toDataURL()}")`
  );
}

export function paintBurlap(
  tile: HTMLCanvasElement,
  mirrored: boolean,
  holes: number
): void {
  tile.width = 512;
  tile.height = 768;
  const context = tile.getContext("2d")!;
  const pixels = context.createImageData(tile.width, tile.height);
  const upperPatch = mirrored ? 0.41 : 0.32;
  const lowerPatch = mirrored ? 0.72 : 0.67;
  const upperColumn = mirrored ? 0.57 : 0.72;
  const lowerColumn = mirrored ? 0.37 : 0.43;
  for (let y = 0; y < tile.height; y++) {
    const row = y / tile.height;
    const edge = 503 + 8 * Math.sin(row * 7) - 7 * Math.cos(row * 15);
    for (let x = 0; x < tile.width; x++) {
      const index = (y * tile.width + x) * 4;
      const column = x / tile.width;
      const patch =
        0.89 *
          Math.exp(
            -(
              ((column - upperColumn) / 0.24) ** 2 +
              ((row - upperPatch) / 0.2) ** 2
            )
          ) +
        0.77 *
          Math.exp(
            -(
              ((column - lowerColumn) / 0.23) ** 2 +
              ((row - lowerPatch) / 0.22) ** 2
            )
          );
      const irregularity = 0.08 * Math.sin(x * 0.12 + y * 0.07);
      const openness = smoothstep(
        (patch + irregularity) * holes * 2,
        0.23,
        0.67
      );

      const warp = Math.abs(Math.sin((x + 5 * Math.sin(y * 0.022)) * 0.21));
      const weft = Math.abs(Math.sin((y + 6 * Math.sin(x * 0.017)) * 0.19));
      const gap = Math.min(warp, weft);
      const hole = smoothstep(gap, 1 - 0.64 * openness, 1.04 - 0.32 * openness);
      const edgeFade = smoothstep(edge - x, -12, 16);
      const shade = 0.66 + 0.12 * patch + 0.14 * (1 - gap);

      pixels.data[index] = 15 * shade;
      pixels.data[index + 1] = 10 * shade;
      pixels.data[index + 2] = 8 * shade;
      pixels.data[index + 3] = 255 * edgeFade * (1 - hole * openness);
    }
  }
  context.putImageData(pixels, 0, 0);
}
