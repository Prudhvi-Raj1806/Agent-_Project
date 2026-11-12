"""Deciding whether a transcript starts with a wake phrase.

Nothing here touches audio, a model or the network: it is a pure function of
the transcript and the accepted phrases, so it can be tested exhaustively and
swapped for a trained wake word model later without changing the listener.
"""

from dataclasses import dataclass
from typing import Protocol


def normalize(text: str) -> str:
    """Lower-case words with no punctuation. The Veda server builds the phrases with the same rule."""
    kept = "".join(ch for ch in text.lower() if ch.isalnum() or ch.isspace())
    return " ".join(kept.split())


@dataclass(frozen=True)
class WakeMatch:
    """The wake phrase was heard. `request` is what followed it, in the speaker's own wording ("" if nothing)."""

    request: str


class WakeDetector(Protocol):
    def check(self, transcript: str) -> WakeMatch | None: ...


class TranscriptWakeDetector:
    """Matches when the transcript starts with one of the phrases, compared as whole normalised words."""

    def __init__(self, phrases: list[str]) -> None:
        candidates = {tuple(normalize(phrase).split()) for phrase in phrases}
        # A phrase of one word would be a greeting or a bare name; either would wake on ordinary speech.
        usable = [words for words in candidates if len(words) >= 2]
        self._phrases = sorted(usable, key=len, reverse=True)

    def check(self, transcript: str) -> WakeMatch | None:
        tokens = transcript.split()
        # (position in `tokens`, normalised word) for every token that has something speakable in it.
        spoken = [(index, word) for index, word in ((i, normalize(t)) for i, t in enumerate(tokens)) if word]
        words = [word for _, word in spoken]
        for phrase in self._phrases:
            if tuple(words[: len(phrase)]) != phrase:
                continue
            last = spoken[len(phrase) - 1][0]
            rest = " ".join(tokens[last + 1 :])
            start = next((i for i, ch in enumerate(rest) if ch.isalnum()), len(rest))
            return WakeMatch(rest[start:])
        return None
