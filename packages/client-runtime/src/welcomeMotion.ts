// First Cut uses a 390 x 360 canvas. The native still is steel plus both spark layers at rest.
const steel = { name: "steel", width: 390, height: 360 } as const;
export const layers = [
  steel,
  { name: "sparks", width: 240, height: 138 },
  { name: "embers", width: 240, height: 138 },
  { name: "flash", width: 86, height: 40 },
  { name: "glint", width: 96, height: 20 },
] as const;
type Layer = (typeof layers)[number];

export const duration = 1300;
export const maxLoadWait = 1000;

export function welcomeLayout(availableWidth: number, availableHeight: number) {
  // The top 80 points are empty bleed for the centred splash. Reclaim them above sign-in.
  const bleed = 80;
  const unit = Math.max(
    0,
    Math.min(
      Math.min(availableWidth, 600) / steel.width,
      Math.max(140, availableHeight - 322) / (steel.height - bleed),
    ),
  );
  return {
    unit,
    layout: { width: steel.width * unit, height: steel.height * unit, marginTop: -bleed * unit },
  };
}

function step(ms: number, begin: number, length: number) {
  "worklet";
  return Math.max(0, Math.min(1, (ms - begin) / length));
}

function smooth(t: number) {
  "worklet";
  return t * t * (3 - 2 * t);
}

export function splashLift(ms: number) {
  "worklet";
  return 1 - smooth(step(ms, 410, 810));
}

export function contentOpacity(ms: number) {
  "worklet";
  return smooth(step(ms, 890, 410));
}

export function motion(layer: Layer, ms: number) {
  "worklet";
  const position = (x: number, y: number, opacity: number, scale = 1, rotation = 0) => ({
    x: x - layer.width / 2,
    y: y - layer.height / 2,
    opacity,
    scale,
    rotation,
  });
  if (layer.name === "steel") return position(195, 180, 1);
  if (layer.name === "sparks" || layer.name === "embers") {
    const t = layer.name === "sparks" ? step(ms, 0, 610) : step(ms, 120, 540);
    const scale = 1 + 0.77 * t;
    // Expand about the cutting tip at (120, 193), below the cropped image's centre.
    return position(120, 193 - 51 * scale + 12 * t * t, 1 - smooth(step(t, 0.23, 0.77)), scale);
  }
  if (layer.name === "flash") {
    const t = step(ms, 75, 650);
    return position(120, 193, 0.89 * smooth(t < 0.2 ? 5 * t : (1 - t) / 0.8), 0.42 + 1.33 * t);
  }
  // Follow the elliptical rim, keeping the highlight tangent as it crosses the steel.
  const t = step(ms, 130, 776);
  const angle = 0.086 + 0.94 * t;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  return position(
    88 + 368 * sin,
    393.26 - 201 * cos,
    smooth(step(t, 0, 0.2)) * (1 - smooth(step(t, 0.66, 0.34))),
    1,
    Math.atan2(201 * sin, 368 * cos),
  );
}
