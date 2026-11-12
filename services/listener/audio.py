"""The microphone. Opening the stream is what holds it; closing releases it (and Windows' microphone icon goes away).

Audio arrives on the device's own callback and waits in a queue, so speech spoken while the caller is busy
(transcribing, say) is delivered afterwards instead of being lost.
"""

import queue
from typing import Callable

import numpy as np
import sounddevice as sd

SAMPLE_RATE = 16_000
FRAME_SAMPLES = 512
# About 48 s of 32 ms frames. A caller that stalls longer than this loses the newest audio, never memory.
MAX_BACKLOG_FRAMES = 1_500


class MicrophoneError(Exception):
    pass


class Microphone:
    def __init__(
        self,
        stream_factory: Callable = sd.InputStream,
        read_timeout_s: float = 1.0,
        max_frames: int = MAX_BACKLOG_FRAMES,
    ) -> None:
        self._factory = stream_factory
        self._read_timeout_s = read_timeout_s
        self._frames: queue.Queue[np.ndarray] = queue.Queue(maxsize=max_frames)
        self._stream = None

    @property
    def is_open(self) -> bool:
        return self._stream is not None

    def _on_audio(self, indata, _frames, _time, _status) -> None:
        try:
            self._frames.put_nowait(indata[:, 0].copy())
        except queue.Full:
            pass

    def _drain(self) -> None:
        while True:
            try:
                self._frames.get_nowait()
            except queue.Empty:
                return

    def open(self) -> None:
        if self._stream is not None:
            return
        self._drain()  # nothing from an earlier session may be heard as new speech
        stream = None
        try:
            stream = self._factory(
                samplerate=SAMPLE_RATE,
                channels=1,
                dtype="float32",
                blocksize=FRAME_SAMPLES,
                callback=self._on_audio,
            )
            stream.start()
        except Exception as err:  # PortAudio raises its own types; any of them means "no usable microphone"
            if stream is not None:
                try:
                    stream.close()
                except Exception:
                    pass
            raise MicrophoneError(str(err) or "No microphone is available.") from err
        self._stream = stream

    def read(self) -> np.ndarray:
        """The next 32 ms of audio: 512 float32 samples. Raises if the device stops delivering."""
        if self._stream is None:
            raise MicrophoneError("The microphone is not open.")
        try:
            return self._frames.get(timeout=self._read_timeout_s)
        except queue.Empty:
            raise MicrophoneError("The microphone stopped delivering audio.") from None

    def flush(self) -> None:
        """Drops audio that is waiting to be read."""
        self._drain()

    def close(self) -> None:
        stream, self._stream = self._stream, None
        if stream is None:
            return
        try:
            stream.stop()
            stream.close()
        except Exception:
            pass
