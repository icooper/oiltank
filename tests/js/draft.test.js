// The calibration draft's bookkeeping.

import assert from "node:assert/strict";
import { test } from "node:test";

import { draft, geometryOf, glassPoints, moveGlassPoint, pointPosition, samePoints } from "../../src/oiltank/web/static/js/draft.js";
import { alongAxis, discRimOffset } from "../../src/oiltank/web/static/js/geometry.js";

test("point lists compare by value", () => {
  const a = [{ at: [2168, 1047.5], fraction: 0.98, note: "x" }];
  assert.ok(samePoints(a, structuredClone(a)));
  assert.ok(!samePoints(a, [{ ...a[0], fraction: 0.97 }]));
  assert.ok(!samePoints(a, []));
});

test("a draft is dirty once it differs from the saved points", () => {
  draft.calibration = { etag: "e", points: [{ t: 0.5, fraction: 0.5 }], positions: [0.5], read_only: false };
  draft.set([{ t: 0.5, fraction: 0.5 }]);
  assert.equal(draft.dirty, false);
  draft.set([{ t: 0.5, fraction: 0.6 }]);
  assert.equal(draft.dirty, true);
  draft.discard();
  assert.equal(draft.dirty, false);
});

test("geometry changes make a draft dirty too, and are sent with it", () => {
  const axis = { top: [1, 2], bottom: [1, 200], half_width: 50, margin: 0.25 };
  draft.calibration = {
    etag: "e", points: [], positions: [], read_only: false, axis, disc: { width: 60, height: 40 },
    anchor: { rect: [0, 0, 50, 50] },
  };
  draft.geometry = geometryOf(draft.calibration);
  draft.set([]);
  assert.equal(draft.dirty, false);
  draft.setGeometry({ axis: { ...axis, half_width: 60 } });
  assert.equal(draft.dirty, true);
  assert.equal(draft.geometryChanged, true);
  assert.equal(draft.pointsChanged, false);
  assert.equal(draft.body.axis.half_width, 60);
  assert.deepEqual(draft.body.disc, { width: 60, height: 40 });
  draft.discard();
  assert.equal(draft.dirty, false);
});

const geometry = { axis: { top: [40, 50], bottom: [10, 150] }, disc: { width: 30, height: 20 } };
const levels = [0, 0.25, 0.5, 0.75, 1];

test("glass marks align to the near rim along a tilted axis", () => {
  const marks = [-0.08, 0.14, 0.36, 0.58, 0.82];
  const points = glassPoints([{ t: 0.8, fraction: 0.95 }], geometry, marks);
  assert.deepEqual(points.map((p) => p.fraction), levels);
  const offset = discRimOffset(geometry);
  for (const [i, p] of points.entries()) {
    const where = alongAxis(geometry.axis, marks[i]);
    assert.ok(p.at.every((v, j) => Math.abs(v + offset[j] - where[j]) < 1e-9));
  }
});

test("older calibrations seed five levels from the current scale", () => {
  const points = glassPoints([{ t: 0.75, fraction: 0.6 }], geometry);
  assert.deepEqual(points.map((p) => p.fraction), levels);
  assert.ok(Math.abs(pointPosition(geometry.axis, points[2]) - 0.625) < 1e-9);
  assert.equal(pointPosition(geometry.axis, points[4]), 1.25);
});

test("moving a mark ties all five positions to the strip axis and keeps their order", () => {
  const original = { t: 0.5, fraction: 0.5, note: "Checked" };
  const points = glassPoints([original], geometry, [0, 0.25, 0.5, 0.75, 1]);
  assert.equal(points[2], original);
  const moved = moveGlassPoint(points, geometry.axis, 0.5, 0.51);
  assert.deepEqual(moved[2], { t: 0.51, fraction: 0.5, note: "Checked" });
  assert.ok(moved.every((point) => Number.isFinite(point.t) && !point.at));
  assert.ok(Math.abs(moved[1].t - pointPosition(geometry.axis, points[1])) <= 0.0005);
  assert.throws(() => moveGlassPoint(points, geometry.axis, 0.5, 1), /marks in order/);
});
