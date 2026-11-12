import numpy as np

from segmenter import Segmenter

FRAME = 512  # samples: 32 ms at 16 kHz


def frame(value: float = 0.0) -> np.ndarray:
    return np.full(FRAME, value, dtype=np.float32)


def feed(segmenter: Segmenter, flags: list[bool], value: float = 0.0) -> list[tuple[int, np.ndarray]]:
    """Pushes one frame per flag; returns (index, segment) for every segment that came out."""
    out = []
    for index, speech in enumerate(flags):
        segment = segmenter.push(frame(value), speech)
        if segment is not None:
            out.append((index, segment))
    return out


def test_silence_never_produces_a_segment():
    assert feed(Segmenter(), [False] * 100) == []


def test_a_segment_ends_after_800_ms_of_silence():
    done = feed(Segmenter(), [True] * 32 + [False] * 40)
    assert len(done) == 1
    index, segment = done[0]
    assert index == 32 + 25 - 1  # the 25th silent frame: 25 x 32 ms = 800 ms
    assert segment.dtype == np.float32
    assert len(segment) == (32 + 25) * FRAME


def test_a_short_pause_does_not_end_the_segment():
    done = feed(Segmenter(), [True] * 10 + [False] * 10 + [True] * 10 + [False] * 25)
    assert len(done) == 1
    assert len(done[0][1]) == 55 * FRAME


def test_a_blip_shorter_than_250_ms_is_dropped():
    assert feed(Segmenter(), [True] * 5 + [False] * 60) == []


def test_continuous_speech_is_cut_at_15_seconds_and_a_new_segment_starts():
    segmenter = Segmenter()
    cap = 15_000 // 32  # 468 frames
    done = feed(segmenter, [True] * 600)
    assert len(done) == 1
    index, segment = done[0]
    assert index == cap - 1
    assert len(segment) == cap * FRAME
    # the rest of the speech becomes its own segment once it ends
    tail = feed(segmenter, [False] * 25)
    assert len(tail) == 1
    assert len(tail[0][1]) == (600 - cap + 25) * FRAME


def test_at_most_300_ms_before_speech_is_kept():
    segmenter = Segmenter()
    assert feed(segmenter, [False] * 30, value=0.5) == []
    done = feed(segmenter, [True] * 32 + [False] * 25, value=1.0)
    assert len(done) == 1
    segment = done[0][1]
    preroll = 300 // 32  # 9 frames
    assert len(segment) == (preroll + 32 + 25) * FRAME
    assert np.all(segment[: preroll * FRAME] == 0.5)
    assert np.all(segment[preroll * FRAME :] == 1.0)


def test_reset_discards_a_partial_segment():
    segmenter = Segmenter()
    assert feed(segmenter, [True] * 20) == []
    segmenter.reset()
    assert feed(segmenter, [False] * 40) == []
