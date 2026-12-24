"""Synthetic variants of the sample frames: a moving disc, image degradation, camera shifts."""

from collections.abc import Callable
from pathlib import Path

import cv2
import numpy as np
import pytest

from oiltank.archive import Archive, ArchivePolicy, ArchiveReader
from oiltank.calibrate import make_background
from oiltank.calibration import Calibration, CalibrationError, ResolutionMismatch
from oiltank.geometry import Aligner
from oiltank.model import Frame, GrayImage, Measurement, Notice, Problem
from oiltank.pipeline import measure
from oiltank.readers import GaugeReader, ReaderConfig, build_reader
from oiltank.web.drafts import strip_view
from tests.cv import synth

ACTUAL_Y = 1047.5


def _measure(
    frame: Frame,
    gray: GrayImage,
    aligner: Aligner,
    reader: GaugeReader,
    calibration: Calibration,
) -> Measurement:
    return measure([synth.with_gray(frame, gray)], aligner, reader, calibration)


def _t_for_y(calibration: Calibration, y: float) -> float:
    top, bottom = calibration.axis.top[1], calibration.axis.bottom[1]
    return 1.0 - (y - top) / (bottom - top)


@pytest.mark.parametrize("new_cy", [1027, 1040, 1060, 1080, 1100, 1120, 1140, 1148])
def test_disc_moved_along_travel(
    new_cy: int,
    sample_frames: list[Frame],
    aligner: Aligner,
    reader: GaugeReader,
    calibration: Calibration,
) -> None:
    frame = sample_frames[0]
    m = _measure(frame, synth.move_disc(frame.gray, new_cy), aligner, reader, calibration)
    assert m.ok, m.problem
    assert m.t == pytest.approx(_t_for_y(calibration, new_cy), abs=0.02)
    assert m.confidence >= 0.8


def test_disc_removed_is_low_confidence(
    sample_frames: list[Frame], aligner: Aligner, reader: GaugeReader, calibration: Calibration
) -> None:
    frame = sample_frames[0]
    m = _measure(frame, synth.remove_disc(frame.gray), aligner, reader, calibration)
    assert not m.ok
    assert m.problem is Problem.LOW_CONFIDENCE
    assert m.fraction is None


def test_background_correction_keeps_moving_disc_and_removes_stationary_glare(
    sample_frames: list[Frame], tmp_path: Path
) -> None:
    base = np.random.default_rng(21).integers(56, 88, (220, 180), dtype=np.uint8)
    cv2.ellipse(base, (84, 46), (21, 12), 0, 0, 360, 252, -1)
    cal = Calibration.model_validate(
        {
            "reference_image": "unused.jpg",
            "frame_size": (180, 220),
            "axis": {"top": (80, 34), "bottom": (80, 166), "half_width": 33},
            "disc": {"width": 40, "height": 24},
            "anchor": {"rect": (32, 180, 106, 30), "search": 5},
        }
    )
    high, low = base.copy(), base.copy()
    cv2.ellipse(high, (80, 77), (20, 12), 0, 0, 360, 160, -1)
    cv2.ellipse(low, (80, 133), (20, 12), 0, 0, 360, 165, -1)
    frame = sample_frames[0]
    a = synth.with_gray(frame, high)
    b = synth.with_gray(frame, synth.shift(synth.gain(low, 0.9), 2, -2))
    cal.use_reference(high)
    aligner = Aligner(cal.anchor, cal.anchor_patch)
    background = make_background(cal, a, b)
    assert background[46, 84] > 220  # the stationary glare is in the background
    assert background[77, 80] < 95 and background[133, 80] < 95  # neither disc is in it
    cal.use_background(background)
    reader = build_reader(ReaderConfig(), cal)
    for source, y in [(a, 77), (b, 133)]:
        m = measure([source], aligner, reader, cal)
        assert m.position is not None
        assert m.position[1] == pytest.approx(y, abs=2)
        assert m.confidence >= 0.8
        strip = m.frames[0].strip
        assert strip is not None and strip.background_corrected
        glare_row = np.argmin(np.abs(strip.t_of_row - cal.axis.t_of((84, 46))))
        assert strip.pixels[glare_row, strip.cols // 2] < 6

    record = Archive(tmp_path, ArchivePolicy.capture()).record(m, [b], cal)
    assert record is not None
    archived = ArchiveReader(tmp_path).record(record.parent.name, record.stem)
    assert archived is not None
    saved = archived.strip()
    assert saved is not None and saved.background_corrected
    reading = reader.read(saved)
    assert reading.t == pytest.approx(m.t)
    view = strip_view(m.frames[0], cal)
    assert view is not None and view["background_corrected"]
    assert view["raw_png"].startswith("data:image/png;base64,")
    assert view["raw_png"] != view["png"]
    assert view["scores"][round(float(view["disc_row"]))] == pytest.approx(
        float(np.nanmax(reading.scores)), abs=1e-4
    )

    assert not measure([synth.with_gray(frame, base)], aligner, reader, cal).ok
    with pytest.raises(CalibrationError, match="disc in both frames"):
        make_background(cal, a, a)


_DEGRADATIONS: dict[str, Callable[[GrayImage], GrayImage]] = {
    "noise5": lambda g: synth.add_noise(g, 5),
    "noise10": lambda g: synth.add_noise(g, 10),
    "noise20": lambda g: synth.add_noise(g, 20),
    "jpeg50": lambda g: synth.jpeg(g, 50),
    "jpeg30": lambda g: synth.jpeg(g, 30),
    "blur1.5": lambda g: synth.blur(g, 1.5),
    "blur3": lambda g: synth.blur(g, 3.0),
    "gain0.75": lambda g: synth.gain(g, 0.75),
    "gain1.25": lambda g: synth.gain(g, 1.25),
    "gamma0.75": lambda g: synth.gamma(g, 0.75),
    "gamma1.33": lambda g: synth.gamma(g, 1.33),
}


@pytest.mark.parametrize("name", list(_DEGRADATIONS))
def test_degraded_image(
    name: str,
    sample_frames: list[Frame],
    aligner: Aligner,
    reader: GaugeReader,
    calibration: Calibration,
) -> None:
    frame = sample_frames[0]
    m = _measure(frame, _DEGRADATIONS[name](frame.gray), aligner, reader, calibration)
    assert m.ok, m.problem
    assert m.indicator is not None
    assert m.indicator[1] == pytest.approx(ACTUAL_Y, abs=2.5)


@pytest.mark.parametrize(("dx", "dy"), [(30, 0), (-30, 20), (0, -30), (12.5, -7.25)])
def test_camera_nudged(
    dx: float,
    dy: float,
    sample_frames: list[Frame],
    aligner: Aligner,
    reader: GaugeReader,
    calibration: Calibration,
) -> None:
    frame = sample_frames[0]
    m = _measure(frame, synth.shift(frame.gray, dx, dy), aligner, reader, calibration)
    assert m.ok, m.problem
    assert m.t == pytest.approx(_t_for_y(calibration, ACTUAL_Y), abs=0.01)
    assert m.indicator is not None
    assert m.indicator[1] == pytest.approx(ACTUAL_Y + dy, abs=2.0)
    shifted_far = np.hypot(dx, dy) > calibration.anchor.recalibrate_shift
    assert (Notice.RECALIBRATE in m.notices) == shifted_far


def test_camera_moved_far(
    sample_frames: list[Frame], aligner: Aligner, reader: GaugeReader, calibration: Calibration
) -> None:
    frame = sample_frames[0]
    moved = np.roll(frame.gray, 400, axis=1)
    m = _measure(frame, moved, aligner, reader, calibration)
    assert m.problem is Problem.CAMERA_MOVED


def test_majority_of_burst_must_agree_on_alignment(
    sample_frames: list[Frame], aligner: Aligner, reader: GaugeReader, calibration: Calibration
) -> None:
    frames = list(sample_frames[:3])
    frames[0] = synth.with_gray(frames[0], np.roll(frames[0].gray, 400, axis=1))
    m = measure(frames, aligner, reader, calibration)
    assert m.ok  # one bad frame out of three is outvoted
    assert sum(not r.alignment.ok for r in m.frames) == 1


@pytest.mark.parametrize(("size", "low_res"), [((1280, 720), False), ((640, 360), True)])
def test_lower_resolutions(
    size: tuple[int, int],
    low_res: bool,
    tmp_path: Path,
    sample_frames: list[Frame],
    calibration: Calibration,
) -> None:
    frame = sample_frames[0]
    small, cal = synth.downscaled(frame.gray, calibration, size, tmp_path)
    m = measure(
        [synth.with_gray(frame, small)],
        Aligner(cal.anchor, cal.anchor_patch),
        build_reader(ReaderConfig(), cal),
        cal,
    )
    assert m.ok, m.problem
    assert m.indicator is not None
    k = size[0] / calibration.frame_size[0]
    assert m.indicator[1] / k == pytest.approx(ACTUAL_Y, abs=4.0)
    assert (Notice.LOW_RESOLUTION in m.notices) == low_res


def test_wrong_resolution_raises(
    tmp_path: Path,
    sample_frames: list[Frame],
    aligner: Aligner,
    reader: GaugeReader,
    calibration: Calibration,
) -> None:
    frame = sample_frames[0]
    small, _ = synth.downscaled(frame.gray, calibration, (640, 360), tmp_path)
    with pytest.raises(ResolutionMismatch):
        _measure(frame, small, aligner, reader, calibration)
