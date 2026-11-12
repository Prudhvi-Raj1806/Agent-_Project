"""What the listener does with each speech segment, and whether it may hold the microphone.

Every decision is made here, and nothing here touches an audio device, a model
or the network: those are passed in. Transcripts are used and dropped. They are
never logged, stored, or put in the health report.
"""

import logging
import threading
from typing import Callable, Literal

import numpy as np

from wake import TranscriptWakeDetector

State = Literal["loading", "listening", "muted", "off", "busy", "no-mic"]
Tone = Literal["chime", "error"]

SAMPLE_RATE = 16_000
# After the phrase on its own, the request must start within this long.
REQUEST_WINDOW_S = 8.0
MAX_REQUEST_CHARS = 2_000
MODEL_NAME = "base.en"

log = logging.getLogger("listener")


class ListenerLoop:
    def __init__(
        self,
        transcribe: Callable[[np.ndarray], str],
        heard: Callable[[str], str],
        tone: Callable[[Tone], None],
        now: Callable[[], float],
    ) -> None:
        self._transcribe = transcribe
        self._heard = heard
        self._tone = tone
        self._now = now
        self._lock = threading.Lock()
        self._ready = False
        self._enabled = False
        self._muted = False
        self._phrases: list[str] = []
        self._detector = TranscriptWakeDetector([])
        self._in_flight = False
        self._waiting_since: float | None = None
        self._wake_hits = 0
        self._mic_error: str | None = None
        self._stt_error: str | None = None
        self._server_error: str | None = None

    # --- told from outside -------------------------------------------------

    def ready(self) -> None:
        """The speech model has loaded."""
        with self._lock:
            self._ready = True

    def loading_failed(self, reason: str) -> None:
        with self._lock:
            self._ready = False
            self._server_error = reason

    def apply_config(self, config: dict | None) -> None:
        """What the Veda server says to do. None means it could not be reached: stop listening."""
        config = config if isinstance(config, dict) else {}
        phrases = config.get("phrases")
        phrases = [p for p in phrases if isinstance(p, str)] if isinstance(phrases, list) else []
        with self._lock:
            # Only a real True switches listening on; anything else is treated as off.
            self._enabled = config.get("enabled") is True
            self._muted = config.get("muted") is True
            if phrases != self._phrases:
                self._phrases = phrases
                self._detector = TranscriptWakeDetector(phrases)

    def mic_failed(self, reason: str) -> None:
        with self._lock:
            self._mic_error = reason

    def mic_ok(self) -> None:
        with self._lock:
            self._mic_error = None

    # --- asked from outside ------------------------------------------------

    @property
    def mic_wanted(self) -> bool:
        with self._lock:
            return self._ready and self._enabled and not self._muted and not self._in_flight

    def health(self) -> dict:
        with self._lock:
            return {
                "state": self._state(),
                "model": MODEL_NAME,
                "wakeHits": self._wake_hits,
                "lastError": self._mic_error or self._stt_error or self._server_error,
            }

    def _state(self) -> State:
        if not self._ready:
            return "loading"
        if self._in_flight:
            return "busy"
        if not self._enabled:
            return "off"
        if self._muted:
            return "muted"
        if self._mic_error:
            return "no-mic"
        return "listening"

    # --- one speech segment ------------------------------------------------

    def on_segment(self, segment: np.ndarray) -> None:
        if not self.mic_wanted:
            return
        started = self._now() - len(segment) / SAMPLE_RATE
        try:
            transcript = self._transcribe(segment).strip()
        except Exception:
            # One bad sentence must not stop the listener; the sentence is dropped.
            with self._lock:
                self._stt_error = "Speech to text failed."
            log.warning("speech to text failed on one sentence")
            return
        with self._lock:
            self._stt_error = None
        if not transcript:
            return

        with self._lock:
            detector = self._detector
            waiting_since = self._waiting_since
            self._waiting_since = None

        match = detector.check(transcript)
        if match is not None:
            with self._lock:
                self._wake_hits += 1
            if match.request:
                self._send(match.request)
            else:
                self._tone("chime")
                with self._lock:
                    self._waiting_since = self._now()
            return

        if waiting_since is not None and started - waiting_since <= REQUEST_WINDOW_S:
            self._send(transcript)

    def _send(self, request: str) -> None:
        with self._lock:
            self._in_flight = True
        try:
            outcome = self._heard(request[:MAX_REQUEST_CHARS])
            with self._lock:
                self._server_error = None
            log.info("request answered: %s", outcome)
        except Exception:
            with self._lock:
                self._server_error = "The Veda server did not answer."
            log.warning("the Veda server did not answer a heard request")
            self._tone("error")
        finally:
            with self._lock:
                self._in_flight = False
