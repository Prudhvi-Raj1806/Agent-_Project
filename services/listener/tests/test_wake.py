import pytest

from wake import TranscriptWakeDetector, WakeMatch, normalize

PHRASES = ["okay my friend", "hey veda", "hey vida"]


@pytest.fixture
def detector() -> TranscriptWakeDetector:
    return TranscriptWakeDetector(PHRASES)


def test_normalize_lower_cases_and_drops_punctuation():
    assert normalize("  Hey, VEDA!  ") == "hey veda"
    assert normalize("J.A.R.V.I.S.") == "jarvis"
    assert normalize("ok   my\tfriend") == "ok my friend"


def test_request_in_the_same_breath_keeps_its_original_wording(detector):
    assert detector.check("Hey, Veda. What's the weather?") == WakeMatch("What's the weather?")


def test_the_phrase_alone_matches_with_an_empty_request(detector):
    assert detector.check("hey veda") == WakeMatch("")
    assert detector.check("Hey Veda!") == WakeMatch("")


def test_an_accepted_spelling_matches(detector):
    assert detector.check("Hey Vida, lights off") == WakeMatch("lights off")


def test_a_name_of_several_words_matches(detector):
    assert detector.check("Okay my friend, play music") == WakeMatch("play music")


def test_the_bare_name_without_a_greeting_does_not_match(detector):
    assert detector.check("veda what's up") is None


def test_the_phrase_in_the_middle_of_a_sentence_does_not_match(detector):
    assert detector.check("I said hey veda yesterday") is None


def test_only_whole_words_match(detector):
    assert detector.check("hey vedanta is a philosophy") is None


@pytest.mark.parametrize("transcript", ["Thank you.", "you", "", "   ", "...", "hey"])
def test_noise_and_empty_transcripts_do_not_match(detector, transcript):
    assert detector.check(transcript) is None


def test_no_phrases_means_nothing_matches():
    assert TranscriptWakeDetector([]).check("hey veda") is None


def test_unusable_phrases_are_ignored():
    # An empty phrase, or a greeting alone, would wake on ordinary speech.
    detector = TranscriptWakeDetector(["", "   ", "hey", "!!!"])
    assert detector.check("hey there") is None
    assert detector.check("anything at all") is None


def test_the_longest_phrase_wins():
    detector = TranscriptWakeDetector(["hey veda", "hey veda two"])
    assert detector.check("Hey Veda Two, lights off") == WakeMatch("lights off")
