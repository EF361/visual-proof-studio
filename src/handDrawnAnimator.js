const { chromium } = require('playwright');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const { PNG } = require('pngjs');
const path = require('path');
const fs = require('fs');
const { resolveTechIcon } = require('./techIcons');
const { framesToMp4 } = require('./videoExport');
const { normalizeStage, escapeHtml, MIN_STAGES, MAX_STAGES } = require('./stages');

const SIZES = {
  square: { width: 1080, height: 1080 },   // 1:1
  portrait: { width: 1080, height: 1350 }, // 4:5
  landscape: { width: 1200, height: 628 }  // 1.91:1
};
const FPS = 16;
const COLORS = ['#1971c2', '#2f9e44', '#e8590c', '#9c36b5', '#c92a2a', '#0c8599', '#e67700', '#5f3dc4'];
const INK = '#1e1e1e';

function fontCss() {
  return [400, 700].map(weight => {
    const file = require.resolve(`@fontsource/kalam/files/kalam-latin-${weight}-normal.woff2`);
    return `@font-face{font-family:'Kalam';font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}) format('woff2')}`;
  }).join('');
}

// Seeded, so the same input always draws the same wobble
function random(seed) {
  let s = seed * 9301 + 49297;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}

/** Rounded rectangle whose points wander a little, like a pen stroke. */
function sketchRect(x, y, w, h, rand, wobble = 3) {
  const r = 26;
  const j = v => (v + (rand() - 0.5) * wobble * 2).toFixed(1);
  return [
    `M ${j(x + r)} ${j(y)}`,
    `Q ${j(x + w / 2)} ${j(y)} ${j(x + w - r)} ${j(y)}`,
    `Q ${j(x + w)} ${j(y)} ${j(x + w)} ${j(y + r)}`,
    `Q ${j(x + w)} ${j(y + h / 2)} ${j(x + w)} ${j(y + h - r)}`,
    `Q ${j(x + w)} ${j(y + h)} ${j(x + w - r)} ${j(y + h)}`,
    `Q ${j(x + w / 2)} ${j(y + h)} ${j(x + r)} ${j(y + h)}`,
    `Q ${j(x)} ${j(y + h)} ${j(x)} ${j(y + h - r)}`,
    `Q ${j(x)} ${j(y + h / 2)} ${j(x)} ${j(y + r)}`,
    `Q ${j(x)} ${j(y)} ${j(x + r + 6)} ${j(y - 1)}`
  ].join(' ');
}

/** Stages snake through the grid: left to right, then right to left. */
function layout(count, size) {
  const { width, height } = SIZES[size];
  let cols;
  if (size === 'landscape') cols = count <= 4 ? count : Math.ceil(count / 2);
  else cols = count <= (size === 'portrait' ? 5 : 3) ? 1 : 2;
  const rows = Math.ceil(count / cols);
  const top = size === 'landscape' ? 120 : 160;
  const bottom = 90;
  const marginX = 60;
  const cellW = (width - marginX * 2) / cols;
  const cellH = (height - top - bottom) / rows;
  const boxW = Math.min(cellW - (size === 'landscape' ? 56 : 90), cols === 1 ? 620 : 420);
  const boxH = Math.min(cellH - 56, 190);

  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / cols);
    let col = i % cols;
    if (row % 2 === 1) col = cols - 1 - col;
    return {
      x: marginX + cellW * col + (cellW - boxW) / 2,
      y: top + cellH * row + (cellH - boxH) / 2,
      w: boxW,
      h: boxH,
      row
    };
  });
}

function arrowBetween(a, b, rand) {
  const gap = 8;
  let p0, p1;
  if (a.row === b.row) {
    const right = b.x > a.x;
    p0 = [right ? a.x + a.w + gap : a.x - gap, a.y + a.h / 2];
    p1 = [right ? b.x - gap : b.x + b.w + gap, b.y + b.h / 2];
  } else {
    p0 = [a.x + a.w / 2, a.y + a.h + gap];
    p1 = [b.x + b.w / 2, b.y - gap];
  }
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const len = Math.hypot(dx, dy);
  const bend = (rand() > 0.5 ? 1 : -1) * Math.min(16, len * 0.18);
  const c = [(p0[0] + p1[0]) / 2 - (dy / len) * bend, (p0[1] + p1[1]) / 2 + (dx / len) * bend];
  const angle = Math.atan2(p1[1] - c[1], p1[0] - c[0]);
  const wing = s => `${(p1[0] - 16 * Math.cos(angle + s)).toFixed(1)} ${(p1[1] - 16 * Math.sin(angle + s)).toFixed(1)}`;
  return {
    line: `M ${p0[0]} ${p0[1]} Q ${c[0].toFixed(1)} ${c[1].toFixed(1)} ${p1[0]} ${p1[1]}`,
    head: `M ${wing(0.5)} L ${p1[0]} ${p1[1]} L ${wing(-0.5)}`
  };
}

function buildHtml({ title, footer, finalMessage, stages, size, colorMode }) {
  const { width, height } = SIZES[size];
  const rand = random(stages.length + title.length);
  const boxes = layout(stages.length, size);
  const color = i => (colorMode === 'onecolor' ? COLORS[0] : COLORS[i % COLORS.length]);
  const wide = boxes[0].w > boxes[0].h * 2.2;

  const nodes = boxes.map((b, i) => {
    const s = stages[i];
    const d = sketchRect(b.x, b.y, b.w, b.h, rand);
    const long = s.label.length > 22 || b.w < 260;
    return `<g class="node" data-i="${i}">
      <path class="fill" d="${d}" fill="url(#hatch${COLORS.indexOf(color(i))})"/>
      <path class="draw" pathLength="1" d="${d}" stroke="${color(i)}" stroke-width="3.5"/>
      <path class="draw" pathLength="1" d="${sketchRect(b.x, b.y, b.w, b.h, rand, 4)}" stroke="${color(i)}" stroke-width="1.5"/>
      <foreignObject x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}">
        <div xmlns="http://www.w3.org/1999/xhtml" class="body ${wide ? 'wide' : ''} ${long ? 'long' : ''}">
          <div class="icon" style="color:${color(i)}">${s.iconSvg}</div>
          <div class="text"><div class="label">${escapeHtml(s.label)}</div>${s.sub ? `<div class="sub">${escapeHtml(s.sub)}</div>` : ''}</div>
        </div>
      </foreignObject>
    </g>`;
  }).join('');

  const arrows = boxes.slice(1).map((b, i) => {
    const a = arrowBetween(boxes[i], b, rand);
    return `<g class="arrow" data-i="${i}">
      <path class="draw line" pathLength="1" d="${a.line}" stroke="${INK}" stroke-width="3"/>
      <path class="head" d="${a.head}" stroke="${INK}" stroke-width="3" fill="none"/>
      <circle class="dot" r="8" fill="${color(i + 1)}"/>
    </g>`;
  }).join('');

  const patterns = COLORS.map((c, i) => `<pattern id="hatch${i}" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(-42)">
    <rect width="11" height="11" fill="${c}" fill-opacity="0.07"/><line x1="0" y1="0" x2="11" y2="0" stroke="${c}" stroke-opacity="0.22" stroke-width="3"/></pattern>`).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    ${fontCss()}
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { width: ${width}px; height: ${height}px; overflow: hidden; background: #fffdf7; color: ${INK}; font-family: 'Kalam', cursive; }
    svg.board { display: block; }
    .draw { fill: none; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1 1; }
    .head { stroke-linecap: round; stroke-linejoin: round; }
    .body { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; text-align: center; padding: 10px 16px; }
    .body.wide { flex-direction: row; gap: 18px; }
    .body.wide .text { text-align: left; }
    .icon svg { display: block; width: ${boxes[0].h < 120 ? 32 : 46}px; height: ${boxes[0].h < 120 ? 32 : 46}px; }
    .label { font-weight: 700; font-size: ${boxes[0].h < 120 ? 24 : 32}px; line-height: 1.15; }
    .long .label { font-size: 22px; }
    .sub { font-size: ${boxes[0].h < 120 ? 16 : 20}px; color: #495057; }
    text { font-family: 'Kalam', cursive; fill: ${INK}; }
  </style></head><body>
  <svg class="board" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>${patterns}</defs>
    <text x="${width / 2}" y="${size === 'landscape' ? 72 : 96}" text-anchor="middle" font-size="${title.length > 34 ? 36 : 50}" font-weight="700">${escapeHtml(title)}</text>
    ${arrows}${nodes}
    <text id="caption" x="${width / 2}" y="${height - 40}" text-anchor="middle" font-size="24"></text>
    ${footer ? `<text x="${width - 24}" y="${height - 12}" text-anchor="end" font-size="17" opacity="0.6">${escapeHtml(footer)}</text>` : ''}
  </svg>
  <script>
    const messages = ${JSON.stringify([...stages.map(s => s.message), finalMessage]).replace(/</g, '\\u003c')};
    const nodes = [...document.querySelectorAll('.node')];
    const arrows = [...document.querySelectorAll('.arrow')];
    const clamp = v => Math.max(0, Math.min(1, v));
    const ease = v => v < 0.5 ? 2 * v * v : 1 - Math.pow(-2 * v + 2, 2) / 2;
    const draw = (el, p) => { el.style.strokeDashoffset = 1 - ease(p); el.style.visibility = p > 0 ? 'visible' : 'hidden'; };
    // Each stage: box outline, then contents, then the arrow to the next one
    const STEP = 1.05;
    window.BUILD = nodes.length * STEP;
    window.render = (t, flow) => {
      nodes.forEach((n, i) => {
        const local = t - i * STEP;
        n.querySelectorAll('.draw').forEach(p => draw(p, clamp(local / 0.55)));
        const shown = clamp((local - 0.35) / 0.3);
        n.querySelector('.fill').style.opacity = shown;
        n.querySelector('foreignObject').style.opacity = shown;
      });
      arrows.forEach((a, i) => {
        const p = clamp((t - i * STEP - 0.65) / 0.4);
        const line = a.querySelector('.line');
        draw(line, p);
        a.querySelector('.head').style.visibility = p >= 1 ? 'visible' : 'hidden';
        const dot = a.querySelector('.dot');
        dot.style.visibility = flow === null ? 'hidden' : 'visible';
        if (flow !== null) {
          const pt = line.getPointAtLength(line.getTotalLength() * ease(clamp(flow * arrows.length - i)));
          dot.setAttribute('cx', pt.x); dot.setAttribute('cy', pt.y);
          dot.style.visibility = flow * arrows.length > i && flow * arrows.length < i + 1 ? 'visible' : 'hidden';
        }
      });
      const current = Math.min(nodes.length - 1, Math.floor(t / STEP));
      document.getElementById('caption').textContent = t >= window.BUILD ? messages[nodes.length] : messages[current];
    };
  </script></body></html>`;
}

/**
 * One shared palette, and unchanged pixels written as transparent, so a long
 * animation stays small enough to upload.
 */
function writeDeltaGif(frames, gifPath, width, height) {
  const palette = quantize(PNG.sync.read(frames[0].buffer).data, 255, { format: 'rgb565' });
  const transparentIndex = palette.length;
  const fullPalette = [...palette, [0, 0, 0]];
  const gif = GIFEncoder();
  let previous = null;

  frames.forEach((frame, n) => {
    const index = applyPalette(PNG.sync.read(frame.buffer).data, palette);
    let out = index;
    if (previous) {
      out = new Uint8Array(index.length);
      for (let i = 0; i < index.length; i++) out[i] = index[i] === previous[i] ? transparentIndex : index[i];
    }
    gif.writeFrame(out, width, height, {
      palette: n === 0 ? fullPalette : undefined,
      delay: frame.delay,
      transparent: n > 0,
      transparentIndex,
      dispose: 1
    });
    previous = index;
  });

  gif.finish();
  fs.writeFileSync(gifPath, Buffer.from(gif.bytes()));
  return fs.statSync(gifPath).size;
}

/**
 * Hand-drawn flowchart that draws itself, stroke by stroke.
 * Same options as generateFlowchartGif, plus size: square | portrait | landscape.
 */
async function generateHandDrawnGif(options = {}) {
  const rawStages = Array.isArray(options.stages)
    ? options.stages.filter(s => s && (typeof s === 'object' || String(s).trim()))
    : [];
  if (rawStages.length < MIN_STAGES || rawStages.length > MAX_STAGES) {
    throw new Error(`Flowchart needs ${MIN_STAGES}-${MAX_STAGES} stages, got ${rawStages.length}.`);
  }

  const size = Object.hasOwn(SIZES, options.size) ? options.size : 'square';
  const { width, height } = SIZES[size];
  const colorMode = options.colorMode === 'onecolor' ? 'onecolor' : 'multicolor';
  const outputDir = options.outputDir || path.join(__dirname, '..', 'public', 'outputs');
  fs.mkdirSync(outputDir, { recursive: true });
  const prefix = options.filenamePrefix || `flowchart_handdrawn_${size}_${Date.now()}`;
  const gifPath = path.join(outputDir, `${prefix}.gif`);
  const mp4Path = path.join(outputDir, `${prefix}.mp4`);

  const stages = rawStages.map((s, i) => {
    const stage = normalizeStage(s, i, rawStages.length);
    return { ...stage, iconSvg: resolveTechIcon(`${stage.label} ${stage.sub}`).svg };
  });

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const frames = [];
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(buildHtml({
      title: String(options.title || '').trim() || 'How It Works',
      footer: String(options.footer || '').trim(),
      finalMessage: String(options.finalMessage || '').trim() || 'All steps complete',
      stages,
      size,
      colorMode
    }));
    await page.evaluate(() => document.fonts.ready);
    const build = await page.evaluate(() => window.BUILD);

    const shoot = async (t, flow, delay) => {
      await page.evaluate(([t, flow]) => window.render(t, flow), [t, flow]);
      frames.push({ buffer: await page.screenshot({ type: 'png' }), delay });
    };

    // Finished picture first: it is the thumbnail people see before playing
    await shoot(build, null, 1200);
    const step = 1 / FPS;
    for (let t = 0; t < build; t += step) await shoot(t, null, 60);
    const flowFrames = FPS * 2;
    for (let f = 0; f < flowFrames; f++) await shoot(build, f / flowFrames, 60);
    await shoot(build, null, 2000);
  } finally {
    await browser.close();
  }

  const bytes = writeDeltaGif(frames, gifPath, width, height);
  const mp4 = options.mp4 ? framesToMp4(frames, mp4Path) : null;

  return {
    success: true,
    gifFilename: path.basename(gifPath),
    gifPath,
    gifUrl: `/outputs/${path.basename(gifPath)}`,
    mp4Filename: mp4 ? path.basename(mp4) : null,
    mp4Url: mp4 ? `/outputs/${path.basename(mp4)}` : null,
    videoPath: mp4,
    size: bytes,
    frameCount: frames.length,
    width,
    height,
    resolution: `${width} × ${height}`,
    colorMode,
    durationSec: Math.round(frames.reduce((a, f) => a + f.delay, 0) / 1000)
  };
}

module.exports = { generateHandDrawnGif, SIZES };
