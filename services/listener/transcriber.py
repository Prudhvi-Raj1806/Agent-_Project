"""Speech to text on this PC. The model is fetched once, the first time; after that it is loaded from disk with no network."""

from typing import Callable

import numpy as np
from faster_whisper import WhisperModel

from loop import MODEL_NAME

# Whisper's own estimate that a stretch of audio holds no speech. Above this, the text is its guess at noise.
NO_SPEECH_LIMIT = 0.6


def load_model(factory: Callable = WhisperModel):
    """Loads the cached model without going online; downloads it only when it is not on this PC yet."""
    options = {"device": "cpu", "compute_type": "int8"}
    try:
        return factory(MODEL_NAME, local_files_only=True, **options)
    except Exception:
        return factory(MODEL_NAME, local_files_only=False, **options)


class Transcriber:
    def __init__(self, model=None) -> None:
        self._model = model if model is not None else load_model()

    def transcribe(self, segment: np.ndarray) -> str:
        """The words in one speech segment, or "" when Whisper thinks it was not speech."""
        parts, _info = self._model.transcribe(
            segment,
            language="en",
            beam_size=1,
            condition_on_previous_text=False,
            without_timestamps=True,
        )
        kept = [part.text.strip() for part in parts if part.no_speech_prob <= NO_SPEECH_LIMIT]
        return " ".join(text for text in kept if text)
