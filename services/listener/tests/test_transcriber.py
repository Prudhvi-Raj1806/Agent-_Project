from types import SimpleNamespace

import numpy as np
import pytest

from transcriber import Transcriber, load_model


def part(text: str, no_speech_prob: float):
    return SimpleNamespace(text=text, no_speech_prob=no_speech_prob)


class FakeModel:
    def __init__(self, parts):
        self.parts = parts
        self.options = None

    def transcribe(self, segment, **options):
        self.options = options
        return iter(self.parts), None


SEGMENT = np.zeros(16_000, dtype=np.float32)


def test_text_whisper_thinks_is_not_speech_is_dropped():
    assert Transcriber(model=FakeModel([part(" Thank you.", 0.9)])).transcribe(SEGMENT) == ""


def test_the_words_of_a_real_sentence_are_joined():
    model = FakeModel([part(" Hey Veda,", 0.1), part(" what time is it", 0.2)])
    assert Transcriber(model=model).transcribe(SEGMENT) == "Hey Veda, what time is it"


def test_only_the_parts_that_sound_like_speech_are_kept():
    model = FakeModel([part(" Hey Veda", 0.1), part(" you", 0.8)])
    assert Transcriber(model=model).transcribe(SEGMENT) == "Hey Veda"


def test_a_part_right_at_the_limit_is_kept():
    assert Transcriber(model=FakeModel([part(" hello", 0.6)])).transcribe(SEGMENT) == "hello"


def test_it_transcribes_english_without_carrying_text_between_sentences():
    model = FakeModel([part(" hi", 0.0)])
    Transcriber(model=model).transcribe(SEGMENT)
    assert model.options["language"] == "en"
    assert model.options["condition_on_previous_text"] is False


def test_a_model_already_on_disk_is_loaded_without_going_online():
    calls = []

    def factory(name, **options):
        calls.append(options)
        return "model"

    assert load_model(factory) == "model"
    assert len(calls) == 1
    assert calls[0]["local_files_only"] is True


def test_a_missing_model_is_downloaded_once():
    calls = []

    def factory(name, **options):
        calls.append(options["local_files_only"])
        if options["local_files_only"]:
            raise RuntimeError("not cached")
        return "model"

    assert load_model(factory) == "model"
    assert calls == [True, False]


def test_a_download_that_fails_is_raised():
    def factory(name, **options):
        raise RuntimeError("no network")

    with pytest.raises(RuntimeError, match="no network"):
        load_model(factory)
