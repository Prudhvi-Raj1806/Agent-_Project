"""The microphone. Opening the stream is what holds it; closing releases it (and Windows' microphone icon goes away)."""

import numpy as np
import sounddevice as sd

SAMPLE_RATE = 16_000
FRAME_SAMPLES = 512


class MicrophoneError(Exception):
    pass


class Microphone:
    def __init__(self) -> None:
        self._stream: sd.InputStream | None = None

    @property
    def is_open(self) -> bool:
        return self._stream is not None

    def open(self) -> None:
        if self._stream is not None:
            return
        try:
            stream = sd.InputStream(samplerate=SAMPLE_RATE, channels=1, dtype="float32", blocksize=FRAME_SAMPLES)
            stream.start()
        except Exception as err:  # PortAudio raises its own types; any of them means "no usable microphone"
            raise MicrophoneError(str(err) or "No microphone is available.") from err
        self._stream = stream

    def read(self) -> np.ndarray:
        """Blocks for the next 32 ms of audio: 512 float32 samples."""
        if self._stream is None:
            raise MicrophoneError("The microphone is not open.")
        try:
            data, _overflowed = self._stream.read(FRAME_SAMPLES)
        except Exception as err:
            raise MicrophoneError(str(err) or "The microphone stopped.") from err
        return data[:, 0]

    def flush(self) -> None:
        """Drops audio that piled up while the listener was busy, so it is never transcribed late."""
        if self._stream is None:
            return
        try:
            waiting = self._stream.read_available
            if waiting > 0:
                self._stream.read(waiting)
        except Exception:
            pass

    def close(self) -> None:
        stream, self._stream = self._stream, None
        if stream is None:
            return
        try:
            stream.stop()
            stream.close()
        except Exception:
            pass
