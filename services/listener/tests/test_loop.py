import logging

import numpy as np
import pytest

from loop import ListenerLoop

ON = {"enabled": True, "muted": False, "phrases": ["hey veda"]}
RATE = 16_000


def seconds(n: float) -> np.ndarray:
    return np.zeros(int(n * RATE), dtype=np.float32)


class Harness:
    """A loop wired to fakes: the next transcript is whatever `says` holds."""

    def __init__(self) -> None:
        self.clock = 0.0
        self.says = ""
        self.heard_calls: list[str] = []
        self.tones: list[str] = []
        self.heard_result: str | Exception = "reply"
        self.transcribe_fails = False
        self.during_heard: tuple[str, bool] | None = None
        self.loop = ListenerLoop(
            transcribe=self._transcribe,
            heard=self._heard,
            tone=self.tones.append,
            now=lambda: self.clock,
        )
        self.loop.ready()
        self.loop.apply_config(ON)

    def _transcribe(self, segment) -> str:
        if self.transcribe_fails:
            raise RuntimeError("the model blew up")
        return self.says

    def _heard(self, text: str) -> str:
        self.heard_calls.append(text)
        self.during_heard = (self.loop.health()["state"], self.loop.mic_wanted)
        if isinstance(self.heard_result, Exception):
            raise self.heard_result
        return self.heard_result

    def hear(self, text: str, length: float = 1.0) -> None:
        self.says = text
        self.loop.on_segment(seconds(length))


@pytest.fixture
def h() -> Harness:
    return Harness()


def test_it_is_loading_and_holds_no_microphone_until_the_model_is_ready():
    loop = ListenerLoop(transcribe=lambda s: "", heard=lambda t: "reply", tone=lambda k: None, now=lambda: 0.0)
    loop.apply_config(ON)
    assert loop.health()["state"] == "loading"
    assert loop.mic_wanted is False


def test_switched_on_and_unmuted_it_listens(h):
    assert h.loop.mic_wanted is True
    assert h.loop.health()["state"] == "listening"


@pytest.mark.parametrize(
    "config, state",
    [
        ({"enabled": False, "muted": False, "phrases": ["hey veda"]}, "off"),
        ({"enabled": True, "muted": True, "phrases": ["hey veda"]}, "muted"),
        (None, "off"),  # the Veda server cannot be reached
        ({}, "off"),  # a reply with nothing usable in it
        ({"enabled": "yes", "muted": False, "phrases": ["hey veda"]}, "off"),  # only a real True switches it on
    ],
)
def test_it_releases_the_microphone_unless_told_to_listen(h, config, state):
    h.loop.apply_config(config)
    assert h.loop.mic_wanted is False
    assert h.loop.health()["state"] == state


def test_it_comes_back_when_the_server_does(h):
    h.loop.apply_config(None)
    h.loop.apply_config(ON)
    assert h.loop.mic_wanted is True
    assert h.loop.health()["state"] == "listening"


def test_a_failed_microphone_shows_until_it_works_again(h):
    h.loop.mic_failed("No input device")
    assert h.loop.health()["state"] == "no-mic"
    assert h.loop.health()["lastError"] == "No input device"
    assert h.loop.mic_wanted is True  # keep trying
    h.loop.mic_ok()
    assert h.loop.health()["state"] == "listening"
    assert h.loop.health()["lastError"] is None


def test_a_request_in_the_same_breath_is_sent_without_a_chime(h):
    h.hear("Hey Veda, what's the weather")
    assert h.heard_calls == ["what's the weather"]
    assert h.tones == []
    assert h.loop.health()["wakeHits"] == 1


def test_the_phrase_alone_chimes_and_takes_the_next_sentence_as_the_request(h):
    h.hear("Hey Veda")
    assert h.tones == ["chime"]
    assert h.heard_calls == []
    h.clock += 3
    h.hear("what's the weather", length=2)
    assert h.heard_calls == ["what's the weather"]
    assert h.loop.health()["wakeHits"] == 1


def test_a_request_that_started_within_8_seconds_counts_even_if_it_ends_later(h):
    h.hear("Hey Veda")
    h.clock += 12
    h.hear("tell me a long story about the sea", length=5)  # started 7 s after the chime
    assert h.heard_calls == ["tell me a long story about the sea"]


def test_a_sentence_that_starts_after_8_seconds_is_not_a_request(h):
    h.hear("Hey Veda")
    h.clock += 12
    h.hear("what's the weather", length=1)  # started 11 s after the chime
    assert h.heard_calls == []
    h.clock += 1
    h.hear("what's the weather", length=1)  # and the window stays closed
    assert h.heard_calls == []


def test_only_one_sentence_follows_a_bare_wake(h):
    h.hear("Hey Veda")
    h.clock += 2
    h.hear("what's the weather")
    h.clock += 2
    h.hear("let's order pizza")
    assert h.heard_calls == ["what's the weather"]


def test_saying_the_phrase_again_while_it_waits_restarts_the_wait(h):
    h.hear("Hey Veda")
    h.clock += 2
    h.hear("Hey Veda")
    assert h.tones == ["chime", "chime"]
    assert h.heard_calls == []


def test_speech_without_the_phrase_goes_nowhere(h, caplog):
    caplog.set_level(logging.DEBUG)
    h.hear("let's order pizza tonight")
    assert h.heard_calls == []
    assert h.tones == []
    assert h.loop.health()["wakeHits"] == 0
    assert "pizza" not in str(h.loop.health())
    assert "pizza" not in caplog.text


def test_a_matched_request_is_not_written_to_the_log_either(h, caplog):
    caplog.set_level(logging.DEBUG)
    h.hear("Hey Veda, what's my bank balance")
    assert "bank" not in caplog.text
    assert "bank" not in str(h.loop.health())


@pytest.mark.parametrize("transcript", ["", "   ", "Thank you.", "you"])
def test_noise_and_empty_transcripts_do_nothing(h, transcript):
    h.hear(transcript)
    assert h.heard_calls == []
    assert h.tones == []


def test_while_a_request_is_being_answered_it_is_busy_and_holds_no_microphone(h):
    h.hear("Hey Veda, what's the weather")
    assert h.during_heard == ("busy", False)
    assert h.loop.health()["state"] == "listening"
    assert h.loop.mic_wanted is True


def test_a_segment_that_arrives_while_muted_is_ignored(h):
    h.loop.apply_config({"enabled": True, "muted": True, "phrases": ["hey veda"]})
    h.hear("Hey Veda, what's the weather")
    assert h.heard_calls == []
    assert h.loop.health()["wakeHits"] == 0


def test_when_the_server_cannot_be_reached_it_plays_the_error_tone_and_listens_again(h):
    h.heard_result = OSError("connection refused")
    h.hear("Hey Veda, what's the weather")
    assert h.tones == ["error"]
    assert h.loop.health()["state"] == "listening"
    assert h.loop.health()["lastError"] == "The Veda server did not answer."


def test_a_later_success_clears_the_error(h):
    h.heard_result = OSError("connection refused")
    h.hear("Hey Veda, what's the weather")
    h.heard_result = "reply"
    h.hear("Hey Veda, what's the weather")
    assert h.loop.health()["lastError"] is None


@pytest.mark.parametrize("outcome", ["busy", "error", "unclear", "mission"])
def test_no_tone_when_the_server_answered(h, outcome):
    h.heard_result = outcome
    h.hear("Hey Veda, what's the weather")
    assert h.tones == []


def test_a_very_long_request_is_cut_to_2000_characters(h):
    h.hear("Hey Veda, " + "a" * 2500)
    assert h.heard_calls == ["a" * 2000]


def test_new_phrases_replace_the_old_ones(h):
    h.loop.apply_config({"enabled": True, "muted": False, "phrases": ["hey nova"]})
    h.hear("Hey Veda, what's the weather")
    assert h.heard_calls == []
    h.hear("Hey Nova, what's the weather")
    assert h.heard_calls == ["what's the weather"]


def test_health_names_the_model(h):
    assert h.loop.health() == {"state": "listening", "model": "base.en", "wakeHits": 0, "lastError": None}


def test_a_transcription_that_fails_drops_the_sentence_and_keeps_listening(h):
    h.transcribe_fails = True
    h.hear("Hey Veda, what's the weather")
    assert h.heard_calls == []
    assert h.loop.health()["state"] == "listening"
    assert h.loop.mic_wanted is True
    assert h.loop.health()["lastError"] == "Speech to text failed."


def test_the_next_sentence_that_transcribes_clears_that_error(h):
    h.transcribe_fails = True
    h.hear("Hey Veda")
    h.transcribe_fails = False
    h.hear("let's order pizza")
    assert h.loop.health()["lastError"] is None
