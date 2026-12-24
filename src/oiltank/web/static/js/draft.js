// The calibration as you're changing it: its points and its geometry (axis, disc, anchor). One
// draft for the whole page, kept until it's saved or discarded (and across a reload, in this tab).
// The server works out new points and checks the draft; this keeps it.

import { ApiError, getJSON, postJSON } from "./api.js";
import { alongAxis, centerFromMark, onAxis } from "./geometry.js";

const KEY = "oiltank-draft";

/** Whether two point lists are the same (points are `{ fraction, at | t, note }`). */
export function samePoints(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

const GEOMETRY = ["axis", "disc", "anchor"];
export const GLASS_LEVELS = [0, 0.25, 0.5, 0.75, 1];
export const glassLabel = (fraction) => `${100 * fraction}%`;

export const pointPosition = (axis, point) => point.t ?? onAxis(axis, point.at).t;

/** Positions and levels for the scale, including travel defaults as in Calibration.scale_points. */
function scalePoints(points, axis) {
  const scale = points.map((p) => ({ fraction: p.fraction, t: pointPosition(axis, p) }));
  const empty = { fraction: 0, t: 0 };
  const full = { fraction: 1, t: 1 };
  if (!scale.length) return [empty, full];
  if (scale.length === 1) scale.push(scale[0].fraction >= 0.5 ? empty : full);
  return scale.sort((a, b) => a.fraction - b.fraction);
}

function inOrder(scale) {
  return scale.every((p, i) => i === 0 || (p.fraction > scale[i - 1].fraction && p.t > scale[i - 1].t));
}

/** Five editable points. Start from the printed marks when known, or from the current scale. */
export function glassPoints(points, geometry, marks) {
  const { axis } = geometry;
  if (marks) {
    const seeded = GLASS_LEVELS.map((fraction, i) =>
      points.find((p) => p.fraction === fraction) ||
      { fraction, at: centerFromMark(geometry, alongAxis(axis, marks[i])), note: "Sight-glass mark" },
    );
    if (inOrder(scalePoints(seeded, axis))) return seeded;
  }
  const scale = scalePoints(points, axis);
  if (!inOrder(scale)) return GLASS_LEVELS.map((fraction) => ({ fraction, at: alongAxis(axis, fraction) }));
  return GLASS_LEVELS.map((fraction) => {
    const existing = points.find((p) => p.fraction === fraction);
    if (existing) return existing;
    const next = scale.findIndex((p) => p.fraction >= fraction);
    const i = next === -1 ? scale.length - 1 : Math.max(1, next);
    const [a, b] = [scale[i - 1], scale[i]];
    const t = a.t + (fraction - a.fraction) * (b.t - a.t) / (b.fraction - a.fraction);
    return { fraction, at: alongAxis(axis, t), note: "Sight-glass mark" };
  });
}

/** Store the five disc centres in strip-axis units, as the YAML writer rounds them. */
export function stripPoints(points, axis) {
  const updated = points.map((point) => ({
    t: Math.round(pointPosition(axis, point) * 1000) / 1000,
    fraction: point.fraction,
    note: point.note ?? "Sight-glass mark",
  }));
  if (!inOrder(scalePoints(updated, axis))) {
    throw new Error("Keep the marks in order from 100% at the top to 0% at the bottom.");
  }
  return updated;
}

/** Move one mark's disc centre along the strip axis. */
export function moveGlassPoint(points, axis, fraction, t) {
  return stripPoints(points.map((point) => point.fraction === fraction ? { ...point, t } : point), axis);
}

/** The geometry part of a calibration: `{ axis, disc, anchor }`. */
export function geometryOf(calibration) {
  return Object.fromEntries(GEOMETRY.map((k) => [k, calibration[k]]));
}

async function send(method, url, body, headers = {}) {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, payload.detail);
  return payload;
}

class Draft extends EventTarget {
  constructor() {
    super();
    this.calibration = null; // the saved calibration, as GET api/calibration gives it
    this.points = null;
    this.geometry = null;
  }

  get dirty() {
    return Boolean(this.calibration && this.points) && (this.pointsChanged || this.geometryChanged);
  }

  get pointsChanged() {
    return Boolean(this.calibration && this.points && !samePoints(this.points, this.calibration.points));
  }

  get geometryChanged() {
    return Boolean(this.calibration && this.geometry && !samePoints(this.geometry, geometryOf(this.calibration)));
  }

  /** The draft as the server takes it. */
  get body() {
    return { points: this.points, ...this.geometry };
  }

  get readOnly() {
    return Boolean(this.calibration && this.calibration.read_only);
  }

  /** Fetch the saved calibration; keep a draft made against it, drop one made against another. */
  async load() {
    const result = await getJSON("api/calibration");
    this.calibration = result.body;
    let kept = null;
    try {
      const stored = JSON.parse(sessionStorage.getItem(KEY) || "null");
      if (stored && stored.etag === this.calibration.etag) kept = stored;
    } catch {
      kept = null;
    }
    this.points = kept ? kept.points : this.calibration.points;
    this.geometry = kept && kept.geometry ? kept.geometry : geometryOf(this.calibration);
    this.changed();
    return this.calibration;
  }

  set(points) {
    this.points = points;
    this.keep();
  }

  /** Change some of the geometry: `{ axis }`, `{ disc }`, `{ anchor }` or several. */
  setGeometry(changes) {
    this.geometry = { ...this.geometry, ...changes };
    this.keep();
  }

  keep() {
    try {
      if (this.dirty) {
        const { points, geometry } = this;
        sessionStorage.setItem(KEY, JSON.stringify({ etag: this.calibration.etag, points, geometry }));
      } else {
        sessionStorage.removeItem(KEY);
      }
    } catch {
      // private browsing and the like: the draft just won't survive a reload
    }
    this.changed();
  }

  discard() {
    this.geometry = geometryOf(this.calibration);
    this.set(this.calibration.points);
  }

  /** The readings over `start`..`end` (ISO) as they'd be with the draft. */
  preview(start, end) {
    return postJSON("api/calibration/preview", { ...this.body, start, end });
  }

  /** What the draft's geometry makes of `frames` (FrameRefs): the reading, the anchor's
   * self-test, warnings, and where the gauge's marks are. */
  check(frames) {
    return postJSON("api/calibration/check", { ...this.body, frames });
  }

  /** The disc-size scan around the draft's size, on `frames`. */
  scan(frames) {
    return postJSON("api/calibration/scan", { ...this.body, frames });
  }

  /** Save the draft as the calibration (and take a reading with it, if `readNow`). */
  async save(readNow) {
    return this.put({ ...this.body, read_now: readNow });
  }

  /** Save a rebase (as `api/calibration/rebase` worked it out), onto `frame`. Only with no other
   * changes: readings can't follow a rebase and an axis edit at once. */
  async saveRebase(rebase, readNow) {
    if (this.dirty) throw new Error("save or discard your other changes first");
    const { points, axis, disc, anchor } = rebase;
    return this.put({ points, axis, disc, anchor, reference: rebase.frame, read_now: readNow });
  }

  async put(body) {
    const saved = await send("PUT", "api/calibration", body, { "If-Match": `"${this.calibration.etag}"` });
    this.calibration = saved;
    this.geometry = geometryOf(saved);
    this.set(saved.points);
    this.dispatchEvent(new Event("saved"));
    return saved;
  }

  changed() {
    this.dispatchEvent(new Event("change"));
  }
}

export const draft = new Draft();
