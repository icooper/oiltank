"""Remove the stationary scene from two aligned images of the sight glass."""

import numpy as np

from oiltank.model import GrayImage


def match_exposure(source: GrayImage, target: GrayImage) -> tuple[float, float]:
    """Fit gain and offset from the sides of two aligned strips, away from the disc.

    Refit after dropping large residuals so specular highlights and local changes in the
    scene have less influence than the shared background.
    """
    edge = max(1, source.shape[1] // 5)
    x = np.concatenate((source[:, :edge], source[:, -edge:]), axis=1).ravel().astype(np.float32)
    y = np.concatenate((target[:, :edge], target[:, -edge:]), axis=1).ravel().astype(np.float32)
    gain, offset = 1.0, float(np.median(y - x))
    for _ in range(3):
        error = np.abs(y - (gain * x + offset))
        keep = error <= max(4.0, float(np.percentile(error, 75)))
        xx, yy = x[keep], y[keep]
        dx = xx - xx.mean()
        variance = float(dx @ dx)
        if variance <= len(xx):
            break
        gain = float(np.clip((dx @ (yy - yy.mean())) / variance, 0.5, 2.0))
        offset = float(np.median(yy - gain * xx))
    return gain, offset


def bright_residual(
    image: GrayImage, background: GrayImage, gain: float, offset: float
) -> GrayImage:
    """Keep new bright detail, discarding the first few levels of registration/JPEG noise."""
    difference = image.astype(np.float32) - gain * background - offset
    return np.asarray(np.clip(np.rint(difference - 4), 0, 255), dtype=np.uint8)
