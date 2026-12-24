// Edit the five glass marks in the same row coordinates the reader scored.

import { colors, image, peek } from "./canvas.js";
import { pointPosition } from "./draft.js";
import { stripRow, stripT } from "./geometry.js";
import { drawStrip, STRIP_CHROME, STRIP_COLS, STRIP_GUTTER } from "./stripview.js";

const TAB_GAP = 30;
const TAB_EDGE = 14;

export class StripEditor {
  constructor(root, onMove) {
    this.stage = root.querySelector("#g-strip-stage");
    this.canvas = root.querySelector("#g-strip");
    this.glassControl = root.querySelector("#g-glass-control");
    this.showGlass = root.querySelector("#g-show-glass");
    this.caption = root.querySelector("#g-strip-source");
    this.apply = root.querySelector("#g-use-marks");
    this.onMove = onMove;
    this.points = [];
    this.tabs = [...root.querySelectorAll("[data-strip-mark]")];
    for (const tab of this.tabs) this.wireTab(tab);
    this.showGlass.addEventListener("change", () => this.draw());
    new ResizeObserver(() => this.draw()).observe(this.stage);
  }

  setModel(geometry, points, readOnly) {
    if (this.geometry !== geometry) this.clear();
    this.geometry = geometry;
    this.points = points;
    this.readOnly = readOnly;
    this.draw();
  }

  clear() {
    this.drag = null;
    this.setResult(null);
  }

  setResult(result) {
    this.strip = result?.strip;
    this.reading = result?.reading;
    const strip = this.strip;
    for (const url of [strip?.png, strip?.raw_png]) {
      if (url) image(url, () => {
        if (this.strip === strip) this.draw();
      });
    }
    this.draw();
  }

  /** The score, guides and calibration points all use the disc-centre row. */
  rowFor(fraction) {
    const { rows, t_first, t_last } = this.strip;
    const point = this.points.find((p) => p.fraction === fraction);
    const t = pointPosition(this.geometry.axis, point);
    return this.clampRow(stripRow(t, t_first, t_last, rows));
  }

  clampRow(row) {
    return Math.max(0, Math.min(this.strip.rows - 1, row));
  }

  move(fraction, row) {
    const { rows, t_first, t_last } = this.strip;
    const t = stripT(this.clampRow(row), t_first, t_last, rows);
    this.onMove({ fraction, t });
  }

  wireTab(tab) {
    const fraction = Number(tab.dataset.stripMark);
    tab.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !this.strip || this.readOnly || this.drag) return;
      tab.setPointerCapture(event.pointerId);
      const row = this.rowFor(fraction);
      const scale = this.canvas.getBoundingClientRect().height / this.strip.rows;
      this.drag = { id: event.pointerId, fraction, row, start: row, y: event.clientY, scale };
      this.draw();
    });
    tab.addEventListener("pointermove", (event) => {
      const drag = this.drag;
      if (drag?.id !== event.pointerId) return;
      drag.row = this.clampRow(drag.start + (event.clientY - drag.y) / drag.scale);
      this.draw();
    });
    const end = (event) => {
      const drag = this.drag;
      if (drag?.id !== event.pointerId) return;
      this.drag = null;
      if (event.type === "pointerup" && drag.row !== drag.start) this.move(fraction, drag.row);
      this.draw();
    };
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) tab.addEventListener(event, end);
    tab.addEventListener("keydown", (event) => {
      if (!this.strip || this.readOnly || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const row = this.rowFor(fraction);
      const next = this.clampRow(row + (event.key === "ArrowUp" ? -1 : 1) * (event.shiftKey ? 5 : 1));
      if (next !== row) this.move(fraction, next);
    });
  }

  draw() {
    if (!this.stage.clientWidth) return;
    const strip = this.strip;
    const raw = strip?.raw_png && this.showGlass.checked ? peek(strip.raw_png) : null;
    this.glassControl.hidden = !strip?.raw_png;
    this.caption.textContent = raw ? "Camera strip with the corrected score graph."
      : strip?.background_corrected ? "Background-corrected strip."
      : strip ? "Camera strip." : "Waiting for a strip from the selected frame.";
    const c = colors();
    const scale = Math.max(0.3, Math.min(1.65, (this.stage.clientWidth - STRIP_CHROME) / STRIP_COLS));
    const detection = strip ? { rows: strip.rows, disc_row: strip.disc_row, ...this.reading } : null;
    drawStrip(this.canvas, raw || (strip && peek(strip.png)), detection, strip, c, scale);
    const enabled = Boolean(strip && this.geometry && this.points.length);
    this.apply.disabled = this.readOnly || !enabled;
    for (const tab of this.tabs) {
      tab.hidden = !enabled;
      tab.disabled = this.readOnly || !enabled;
    }
    if (enabled) this.drawGuides(scale, c);
  }

  drawGuides(scale, c) {
    const ctx = this.canvas.getContext("2d");
    const height = Math.round(this.strip.rows * scale);
    const left = STRIP_GUTTER;
    const stripWidth = Math.round(STRIP_COLS * scale);
    const marks = this.tabs.map((tab) => {
      const fraction = Number(tab.dataset.stripMark);
      const active = fraction === this.drag?.fraction;
      const row = active ? this.drag.row : this.rowFor(fraction);
      const y = (row + 0.5) * scale;
      tab.setAttribute("aria-valuemax", this.strip.rows - 1);
      tab.setAttribute("aria-valuenow", Math.round(row));
      tab.setAttribute("aria-valuetext", `Strip row ${Math.round(row) + 1}`);
      return { tab, y, active };
    }).sort((a, b) => a.y - b.y);
    let next = TAB_EDGE;
    for (const mark of marks) {
      mark.tabY = Math.max(next, mark.y);
      next = mark.tabY + TAB_GAP;
    }
    next = height - TAB_EDGE;
    for (const mark of [...marks].reverse()) {
      mark.tabY = Math.min(next, mark.tabY);
      next = mark.tabY - TAB_GAP;
    }
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = c.muted;
    ctx.beginPath();
    ctx.moveTo(left + stripWidth / 2, 0);
    ctx.lineTo(left + stripWidth / 2, height);
    ctx.stroke();
    for (const { tab, tabY, y, active } of marks) {
      tab.style.top = `${tabY}px`;
      ctx.strokeStyle = c.mark;
      ctx.lineWidth = active ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(left - 8, tabY);
      ctx.lineTo(left, y);
      ctx.lineTo(stripWidth + STRIP_CHROME - 1, y);
      ctx.stroke();
    }
    ctx.restore();
  }
}
