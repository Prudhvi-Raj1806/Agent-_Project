"""Speech to text on this PC. The model downloads once on first use; after that nothing is fetched."""

import numpy as np
from faster_whisper import WhisperModel

from loop import MODEL_NAME

# Whisper's own estimate that a stretch of audio holds no speech. Above this, the text is its guess at noise.
NO_SPEECH_LIMIT = 0.6


class Transcriber:
    def __init__(self) -> None:
        self._model = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8")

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
