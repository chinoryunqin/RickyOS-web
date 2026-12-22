// Grayscale and border detection adapted from RickyOS FilesPage.html (MIT, see licenses.txt).
const CROP_WHITE_THRESHOLD = 245;
const CROP_BACKGROUND_TOLERANCE = 28;
const CROP_BACKGROUND_MAX_SPREAD = 24;
const CROP_EDGE_SAMPLE_SIZE = 12;
const CROP_PADDING_PX = 8;
const MIN_CROP_SAVINGS_RATIO = 0.08;
const MIN_COLOR_CROP_SAVINGS_RATIO = 0.2;
const MIN_CROP_DIMENSION = 240;
function applyGrayscale(ctx, width, height) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    // Alpha-blend against white background before grayscaling (handles transparent PNGs)
    const a = data[i + 3] / 255;
    const blendedR = data[i] * a + 255 * (1 - a);
    const blendedG = data[i + 1] * a + 255 * (1 - a);
    const blendedB = data[i + 2] * a + 255 * (1 - a);
    const gray = Math.round(blendedR * 0.299 + blendedG * 0.587 + blendedB * 0.114);
    data[i] = gray;
    data[i + 1] = gray;
    data[i + 2] = gray;
    data[i + 3] = 255;
  }
  ctx.putImageData(imageData, 0, 0);
}
function blendedPixel(data, i) {
  const alpha = data[i + 3] / 255;
  return {
    r: data[i] * alpha + 255 * (1 - alpha),
    g: data[i + 1] * alpha + 255 * (1 - alpha),
    b: data[i + 2] * alpha + 255 * (1 - alpha),
  };
}

function estimateCropBackground(data, width, height) {
  const sampleSize = Math.min(CROP_EDGE_SAMPLE_SIZE, Math.floor(width / 8), Math.floor(height / 8));
  if (sampleSize < 2) return null;

  // Use corners plus edge midpoints so colored margins work without trimming full-bleed art.
  const samples = [];
  const points = [
    [0, 0],
    [width - sampleSize, 0],
    [0, height - sampleSize],
    [width - sampleSize, height - sampleSize],
    [Math.floor((width - sampleSize) / 2), 0],
    [Math.floor((width - sampleSize) / 2), height - sampleSize],
    [0, Math.floor((height - sampleSize) / 2)],
    [width - sampleSize, Math.floor((height - sampleSize) / 2)],
  ];

  for (const [startX, startY] of points) {
    let r = 0,
      g = 0,
      b = 0,
      count = 0;
    for (let y = startY; y < startY + sampleSize; y++) {
      const row = y * width * 4;
      for (let x = startX; x < startX + sampleSize; x++) {
        const px = blendedPixel(data, row + x * 4);
        r += px.r;
        g += px.g;
        b += px.b;
        count++;
      }
    }
    samples.push({ r: r / count, g: g / count, b: b / count });
  }

  const avg = samples.reduce(
    (sum, px) => ({
      r: sum.r + px.r,
      g: sum.g + px.g,
      b: sum.b + px.b,
    }),
    { r: 0, g: 0, b: 0 },
  );
  avg.r /= samples.length;
  avg.g /= samples.length;
  avg.b /= samples.length;

  const maxSpread = samples.reduce(
    (spread, px) => Math.max(spread, Math.abs(px.r - avg.r), Math.abs(px.g - avg.g), Math.abs(px.b - avg.b)),
    0,
  );

  if (maxSpread > CROP_BACKGROUND_MAX_SPREAD) return null;
  return avg;
}

function isCropContentPixel(px, background) {
  if (background) {
    return (
      Math.abs(px.r - background.r) > CROP_BACKGROUND_TOLERANCE ||
      Math.abs(px.g - background.g) > CROP_BACKGROUND_TOLERANCE ||
      Math.abs(px.b - background.b) > CROP_BACKGROUND_TOLERANCE
    );
  }
  return px.r < CROP_WHITE_THRESHOLD || px.g < CROP_WHITE_THRESHOLD || px.b < CROP_WHITE_THRESHOLD;
}

function isNearWhiteBackground(background) {
  return (
    background &&
    background.r >= CROP_WHITE_THRESHOLD &&
    background.g >= CROP_WHITE_THRESHOLD &&
    background.b >= CROP_WHITE_THRESHOLD
  );
}

function findNonWhiteBounds(ctx, width, height) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const background = estimateCropBackground(data, width, height);
  let left = width,
    top = height,
    right = -1,
    bottom = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = row + x * 4;
      const px = blendedPixel(data, i);

      if (isCropContentPixel(px, background)) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }

  if (right < left || bottom < top) return null;

  left = Math.max(0, left - CROP_PADDING_PX);
  top = Math.max(0, top - CROP_PADDING_PX);
  right = Math.min(width - 1, right + CROP_PADDING_PX);
  bottom = Math.min(height - 1, bottom + CROP_PADDING_PX);

  const cropW = right - left + 1;
  const cropH = bottom - top + 1;
  const savedRatio = 1 - (cropW * cropH) / (width * height);
  // Colored-background crops need a bigger win to avoid shaving illustrated pages.
  const minSavedRatio =
    background && !isNearWhiteBackground(background) ? MIN_COLOR_CROP_SAVINGS_RATIO : MIN_CROP_SAVINGS_RATIO;
  if (savedRatio < minSavedRatio) return null;

  return { x: left, y: top, width: cropW, height: cropH };
}

function canvas(width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw Error('memory');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

export function encode(c, quality) {
  return new Promise((resolve, reject) =>
    c.toBlob((blob) => (blob ? resolve(blob) : reject(Error('memory'))), 'image/jpeg', quality / 100),
  );
}

export async function decode(blob) {
  const img = new Image();
  const url = URL.createObjectURL(blob);
  try {
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || img.naturalWidth * img.naturalHeight > 32000000) throw Error('memory');
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Bound the crop detector separately from the full-resolution input.
function bounds(img, crop) {
  const { naturalWidth: w, naturalHeight: h } = img;
  const scale = Math.min(1, 1200 / Math.max(w, h));
  if (crop && Math.min(w, h) >= MIN_CROP_DIMENSION) {
    const cw = Math.round(w * scale),
      ch = Math.round(h * scale);
    const ctx = canvas(cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    const box = findNonWhiteBounds(ctx, cw, ch);
    ctx.canvas.width = 0;
    if (box) return [(box.x * w) / cw, (box.y * h) / ch, (box.width * w) / cw, (box.height * h) / ch];
  }
  return [0, 0, w, h];
}

// Keep chapter ornaments intact, including those with anonymous filenames.
export function isSeparator(img, path) {
  const { naturalWidth: w, naturalHeight: h } = img;
  if (Math.max(w, h) < 200) return true;
  if (Math.min(w, h) >= 150) return false;
  if (
    Math.min(w, h) < 10 ||
    w / h > 10 ||
    h / w > 10 ||
    /separator|divider|ornament|break|flourish|scene|divid|decor/i.test(path.split('/').pop())
  )
    return true;
  const scale = Math.min(1, 100 / Math.max(w, h));
  const width = Math.max(2, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale));
  const ctx = canvas(width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  ctx.canvas.width = 0;
  let same = 0;
  const half = Math.floor(width / 2);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < half; x++) {
      const a = 4 * (y * width + x),
        b = 4 * (y * width + width - 1 - x);
      if ([0, 1, 2].every((i) => Math.abs(pixels[a + i] - pixels[b + i]) < 30)) same++;
    }
  return same / (half * height) >= 0.85;
}

// Slice the source directly. No full-size intermediate rotated canvas.
// Rotated panels always progress from top to bottom in the original image.
function layout(w, h, opt, locked, override) {
  const { width, height, overlap } = opt;
  const mode = locked ? 'fit' : (override ?? opt.mode);
  const wide = w > h * 1.15 || !!override;
  const horizontal = mode === 'horizontal' && (w >= h || override);
  const vertical = mode === 'vertical';
  const turn = horizontal || (wide && mode === 'rotate');
  const reverse = mode === 'rtl';
  const halves = wide && (reverse || mode === 'ltr');
  const along = turn ? h : w,
    across = turn ? w : h;
  let count = 1,
    span = along;
  if (halves) {
    count = 2;
    span = along / 2;
  } else if ((horizontal || vertical) && Number.isFinite(width)) {
    // Fill the long edge as far as the source permits, then distribute overlap evenly.
    const scale = Math.min(1, height / across);
    span = Math.min(along, width / scale);
    const step = span * (1 - overlap / 100);
    count = 1 + Math.ceil((along - span) / step);
    if (count > 32) throw Error('panels');
  }
  const scale = Math.min(1, width / span, height / across);
  return {
    turn,
    reverse,
    count,
    span,
    along,
    dw: Math.max(1, Math.round(span * scale)),
    dh: Math.max(1, Math.round(across * scale)),
  };
}

export async function render(img, settings, locked, override, signal) {
  const [x, y, w, h] = bounds(img, settings.crop && !locked);
  const { turn, reverse, count, span, along, dw, dh } = layout(w, h, settings, locked, override);
  const parts = [];
  for (let i = 0; i < count; i++) {
    if (signal?.aborted) throw Error('cancelled');
    const index = reverse ? count - 1 - i : i;
    const offset = count === 1 ? 0 : (index * (along - span)) / (count - 1);
    const ctx = canvas(dw, dh);
    try {
      if (turn) {
        const cw = settings.direction === 'cw';
        ctx.translate(cw ? dw : 0, cw ? 0 : dh);
        ctx.rotate(((cw ? 1 : -1) * Math.PI) / 2);
        ctx.drawImage(img, x, y + offset, w, span, 0, 0, dh, dw);
      } else ctx.drawImage(img, x + offset, y, span, h, 0, 0, dw, dh);
      if (settings.gray) applyGrayscale(ctx, dw, dh);
      parts.push(await encode(ctx.canvas, settings.quality));
    } finally {
      ctx.canvas.width = 0;
    }
  }
  return { parts, turn, dw, dh };
}
