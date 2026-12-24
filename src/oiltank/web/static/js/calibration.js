// Calibration controls for Gauge and the shared draft bar.

import { getJSON } from "./api.js";
import { colors } from "./canvas.js";
import { drawChart, PLOT } from "./chart.js";
import { draft } from "./draft.js";
import { DAY, TimeScale } from "./timescale.js";

const PREVIEW_DAYS = 30;

/** The past month's readings under the saved calibration and the current draft. */
export class CalibrationPreview {
  constructor(root) {
    this.root = root;
    this.plot = root.querySelector("#preview-plot");
    this.chart = root.querySelector("#preview-chart");
    this.legend = root.querySelector("#preview-legend");
    this.message = root.querySelector("#preview-message");
    this.previewTimer = null;
    this.generation = 0;
    new ResizeObserver(() => {
      if (this.plot.clientWidth && this.previewData) this.draw();
    }).observe(this.plot);
  }

  schedule() {
    clearTimeout(this.previewTimer);
    const generation = ++this.generation;
    this.previewTimer = setTimeout(() => this.load(generation), 300);
  }

  async load(generation) {
    if (!this.root.getClientRects().length) return;
    const end = new Date();
    const start = new Date(end.getTime() - PREVIEW_DAYS * DAY * 1000);
    const range = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() });
    try {
      const [saved, changed] = await Promise.all([
        getJSON(`api/readings?${range}`).then((r) => r.body),
        draft.dirty ? draft.preview(start.toISOString(), end.toISOString()) : null,
      ]);
      if (generation !== this.generation) return;
      this.previewData = { saved, changed, start: start / 1000, end: end / 1000 };
      this.legend.hidden = !changed || !saved.readings.ts.length;
      this.message.textContent = saved.readings.ts.length ? "" : "No readings in the last 30 days.";
      this.draw();
    } catch (error) {
      if (generation !== this.generation) return;
      this.previewData = null;
      this.plot.hidden = true;
      this.legend.hidden = true;
      this.message.textContent = error.message;
    }
  }

  draw() {
    const { saved, changed, start, end } = this.previewData;
    this.plot.hidden = false;
    const width = Math.max(200, this.plot.clientWidth);
    const scale = new TimeScale(start, end, PLOT.left, width - PLOT.left - PLOT.right);
    drawChart(this.chart, width, 200, scale, changed || saved, colors(), { before: changed ? saved : null });
  }
}

/** The bar that says there are unsaved changes, on every view, with Save and Discard. */
export function wireDraftBar() {
  const bar = document.getElementById("draft-bar");
  const message = document.getElementById("draft-message");
  // The bar is fixed to the bottom of the window; room is kept under the page for it, so it
  // never covers the end of the content (its height changes as it wraps on narrow screens).
  const makeRoom = () => {
    document.body.style.paddingBottom = bar.hidden ? "" : `${bar.offsetHeight}px`;
  };
  new ResizeObserver(makeRoom).observe(bar);
  const update = () => {
    bar.hidden = !draft.dirty || draft.readOnly;
    if (bar.hidden) message.textContent = "";
    makeRoom();
  };
  draft.addEventListener("change", update);
  document.getElementById("draft-review").addEventListener("click", (event) => {
    const preview = document.getElementById("calibration-preview");
    if (!preview.getClientRects().length) return;
    event.preventDefault();
    preview.focus();
  });
  document.getElementById("draft-discard").addEventListener("click", () => draft.discard());
  document.getElementById("draft-save").addEventListener("click", async () => {
    message.textContent = "Saving…";
    try {
      await draft.save(document.getElementById("read-after").checked);
      message.textContent = "";
    } catch (error) {
      message.textContent = error.status === 412 ? `${error.message}.` : `Not saved: ${error.message}`;
    }
  });
  update();
}
