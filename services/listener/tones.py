"""Two short generated sounds: "I heard you, go on" and "that did not work". No audio files."""

import numpy as np
import sounddevice as sd

RATE = 44_100
TONES = {"chime": (880.0, 0.12), "error": (220.0, 0.25)}


def play(kind: str) -> None:
    """Plays the tone and returns when it has finished. A PC with no speakers is not an error."""
    frequency, seconds = TONES.get(kind, TONES["error"])
    t = np.arange(int(RATE * seconds)) / RATE
    wave = 0.2 * np.sin(2 * np.pi * frequency * t)
    fade = np.minimum(1.0, np.minimum(t, seconds - t) / 0.01)  # 10 ms in and out, so it does not click
    try:
        sd.play((wave * fade).astype(np.float32), RATE)
        sd.wait()
    except Exception:
        pass
