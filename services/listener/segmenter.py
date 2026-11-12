"""Cutting a stream of audio frames into speech segments.

The caller says, frame by frame, whether the frame is speech. A segment ends
after a stretch of silence, or when it reaches the length cap. Audio lives only
in memory here and is handed on or dropped; nothing is written anywhere.
"""

from collections import deque

import numpy as np


class Segmenter:
    def __init__(
        self,
        frame_ms: int = 32,
        end_silence_ms: int = 800,
        max_ms: int = 15_000,
        min_speech_ms: int = 250,
        preroll_ms: int = 300,
    ) -> None:
        self._frame_ms = frame_ms
        self._end_frames = max(1, end_silence_ms // frame_ms)
        self._max_frames = max(1, max_ms // frame_ms)
        self._min_speech_ms = min_speech_ms
        # A little audio from just before speech starts, so the first syllable is not clipped.
        self._preroll: deque[np.ndarray] = deque(maxlen=max(0, preroll_ms // frame_ms))
        self._lead: list[np.ndarray] = []
        self._body: list[np.ndarray] = []
        self._speech_frames = 0
        self._silence_run = 0

    def reset(self) -> None:
        """Drops everything held, including a segment in progress."""
        self._preroll.clear()
        self._lead = []
        self._body = []
        self._speech_frames = 0
        self._silence_run = 0

    def push(self, frame: np.ndarray, speech: bool) -> np.ndarray | None:
        """Takes the next frame. Returns a finished segment, or None while there is nothing to hand over."""
        if not self._body:
            if not speech:
                self._preroll.append(frame)
                return None
            self._lead = list(self._preroll)
            self._preroll.clear()

        self._body.append(frame)
        if speech:
            self._speech_frames += 1
            self._silence_run = 0
        else:
            self._silence_run += 1

        ended = self._silence_run >= self._end_frames
        if not ended and len(self._body) < self._max_frames:
            return None

        long_enough = self._speech_frames * self._frame_ms >= self._min_speech_ms
        segment = np.concatenate(self._lead + self._body).astype(np.float32) if long_enough else None
        self.reset()
        return segment
