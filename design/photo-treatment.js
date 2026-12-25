// Turns any band photo into the concert-watch look: crop around a focus
// point, automatic levels, then a two-tone colour map. Runs in the browser on
// a canvas, with no dependencies.

export const SIZES = {
  player: { width: 1120, height: 440 },
  email: { width: 600, height: 336 },
  row: { width: 224, height: 144 },
};

// Dark to light. Each stop is [position, r, g, b].
export const TONES = {
  pink: [
    [0, 14, 13, 16],
    [0.3, 62, 22, 29],
    [0.62, 168, 74, 86],
    [0.86, 255, 148, 164],
    [1, 255, 222, 214],
  ],
  sepia: [
    [0, 14, 13, 16],
    [0.3, 48, 38, 36],
    [0.62, 122, 99, 88],
    [0.86, 196, 168, 150],
    [1, 247, 230, 212],
  ],
};

const TARGET_MEDIAN = 0.32; // how dark the finished photo should be

function buildColourTable(stops) {
  const table = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1;
    while (k < stops.length - 1 && t > stops[k][0]) k++;
    const a = stops[k - 1];
    const b = stops[k];
    const f = (t - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 3; c++) table[i * 3 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
  }
  return table;
}

// Stretches contrast, then brightens or darkens so every photo ends up
// equally dark. Returns a 256-entry brightness lookup.
export function autoLevels(histogram, total) {
  const at = (share) => {
    let sum = 0;
    for (let i = 0; i < 256; i++) if ((sum += histogram[i]) >= share * total) return i;
    return 255;
  };
  const low = at(0.02);
  const high = Math.max(at(0.985), low + 1);
  const median = Math.min(0.95, Math.max(0.05, (at(0.5) - low) / (high - low)));
  // Limits stop very dark or very bright photos from being pushed too far.
  const gamma = Math.min(2.6, Math.max(0.6, Math.log(TARGET_MEDIAN) / Math.log(median)));
  return Uint8ClampedArray.from({ length: 256 }, (_, i) => {
    const v = Math.min(1, Math.max(0, (i - low) / (high - low)));
    return Math.round(255 * v ** gamma);
  });
}

// The largest area of the right shape, centred on the focus point as far as
// the photo's edges allow.
export function chooseCrop(W, H, size, focus) {
  const scale = Math.min(W / size.width, H / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  const clamp = (v, max) => Math.min(max, Math.max(0, v));
  return {
    x: clamp(focus.x * W - width / 2, W - width),
    y: clamp(focus.y * H - height / 2, H - height),
    width,
    height,
  };
}

/**
 * @param image  a loaded <img>, ImageBitmap or canvas
 * @param size   one of SIZES
 * @param tone   'pink' (selected band) or 'sepia' (every other band)
 * @param focus  { x, y } from 0 to 1: the point to keep in frame, usually a face.
 *               Defaults to the upper middle, where faces tend to be.
 * @returns a canvas; call toBlob('image/jpeg', 0.82) on it to upload
 */
export function treatPhoto(image, { size, tone, focus = { x: 0.5, y: 0.35 } }) {
  const crop = chooseCrop(image.naturalWidth ?? image.width, image.naturalHeight ?? image.height, size, focus);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#0E0D10'; // transparent logos and PNGs land on the app background
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, size.width, size.height);

  const pixels = ctx.getImageData(0, 0, size.width, size.height);
  const d = pixels.data;
  const histogram = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const grey = Math.round(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]);
    d[i] = grey;
    histogram[grey]++;
  }
  const levels = autoLevels(histogram, d.length / 4);
  const colours = buildColourTable(TONES[tone]);
  for (let i = 0; i < d.length; i += 4) {
    const c = levels[d[i]] * 3;
    d[i] = colours[c];
    d[i + 1] = colours[c + 1];
    d[i + 2] = colours[c + 2];
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
