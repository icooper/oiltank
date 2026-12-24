// The gauge over time: each archived reading's strip as a column, on the same time axis as the
// chart, with the gauge's marks across it and the reader's position as dots.

import { sized } from "./canvas.js";
import { gridRow, mergeLabels } from "./geometry.js";

/** `image` is a server-rendered strip chart with its own start and end times. */
export function drawStrips(canvas, width, height, scale, image, series, c) {
  const ctx = sized(canvas, width, height);
  ctx.fillStyle = c.empty;
  ctx.fillRect(scale.left, 0, scale.width, height);

  ctx.save();
  ctx.beginPath();
  ctx.rect(scale.left, 0, scale.width, height);
  ctx.clip();
  if (image && image.min < scale.max && image.max > scale.min) {
    const x = scale.x(image.min);
    ctx.drawImage(image.bitmap, x, 0, scale.x(image.max) - x, height);
  }
  const scaleInfo = series?.scale;
  if (!scaleInfo) {
    ctx.restore();
    return;
  }
  const yOf = (t) => ((gridRow(scaleInfo, t) + 0.5) / scaleInfo.rows) * height;

  const r = series.readings;
  ctx.fillStyle = c.accent;
  ctx.globalAlpha = 0.85;
  for (let i = 0; i < r.ts.length; i += 1) {
    if (r.ts[i] < scale.min || r.ts[i] > scale.max || r.t[i] == null || r.level[i] == null) continue;
    ctx.fillRect(scale.x(r.ts[i]) - 1, yOf(r.t[i]) - 1, 2, 2);
  }
  ctx.restore();

  ctx.font = "11px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.setLineDash([4, 4]);
  const marks = scaleInfo.ticks
    .map((tick) => ({ y: Math.round(yOf(tick.t)) + 0.5, label: tick.label }))
    .filter((m) => m.y >= 0 && m.y <= height);
  ctx.strokeStyle = c.mark;
  for (const m of marks) {
    ctx.beginPath();
    ctx.moveTo(scale.left, m.y);
    ctx.lineTo(scale.left + scale.width, m.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = c.muted;
  for (const m of mergeLabels(marks, 12)) ctx.fillText(m.label, scale.left - 6, m.y);
}
