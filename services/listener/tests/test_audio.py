import numpy as np
import pytest

from audio import FRAME_SAMPLES, Microphone, MicrophoneError


class FakeStream:
    def __init__(self, **kwargs):
        self.callback = kwargs["callback"]
        self.started = False
        self.closed = False

    def start(self):
        self.started = True

    def stop(self):
        self.started = False

    def close(self):
        self.closed = True


def frame(value: float) -> np.ndarray:
    return np.full((FRAME_SAMPLES, 1), value, dtype=np.float32)


@pytest.fixture
def streams():
    return []


def make_mic(streams, **kwargs) -> Microphone:
    def factory(**opts):
        stream = FakeStream(**opts)
        streams.append(stream)
        return stream

    return Microphone(stream_factory=factory, read_timeout_s=0.05, **kwargs)


def push(stream: FakeStream, value: float) -> None:
    stream.callback(frame(value), FRAME_SAMPLES, None, None)


def test_audio_that_arrives_while_the_caller_is_busy_is_all_delivered_in_order(streams):
    mic = make_mic(streams)
    mic.open()
    for value in (1.0, 2.0, 3.0):
        push(streams[0], value)
    assert [float(mic.read()[0]) for _ in range(3)] == [1.0, 2.0, 3.0]


def test_a_read_returns_one_frame_of_mono_float32(streams):
    mic = make_mic(streams)
    mic.open()
    push(streams[0], 0.5)
    data = mic.read()
    assert data.shape == (FRAME_SAMPLES,)
    assert data.dtype == np.float32


def test_flush_drops_what_is_waiting(streams):
    mic = make_mic(streams)
    mic.open()
    push(streams[0], 1.0)
    push(streams[0], 2.0)
    mic.flush()
    with pytest.raises(MicrophoneError):
        mic.read()


def test_a_reopened_microphone_starts_with_nothing_left_from_before(streams):
    mic = make_mic(streams)
    mic.open()
    push(streams[0], 1.0)
    mic.close()
    mic.open()
    with pytest.raises(MicrophoneError):
        mic.read()


def test_a_full_backlog_drops_new_audio_instead_of_growing_forever(streams):
    mic = make_mic(streams, max_frames=3)
    mic.open()
    for value in (1.0, 2.0, 3.0, 4.0, 5.0):
        push(streams[0], value)
    assert [float(mic.read()[0]) for _ in range(3)] == [1.0, 2.0, 3.0]
    with pytest.raises(MicrophoneError):
        mic.read()


def test_closing_releases_the_stream(streams):
    mic = make_mic(streams)
    mic.open()
    assert mic.is_open
    mic.close()
    assert not mic.is_open
    assert streams[0].closed and not streams[0].started


def test_opening_twice_opens_one_stream(streams):
    mic = make_mic(streams)
    mic.open()
    mic.open()
    assert len(streams) == 1


def test_a_stream_that_will_not_start_is_a_microphone_error():
    def factory(**opts):
        raise OSError("No input device")

    with pytest.raises(MicrophoneError, match="No input device"):
        Microphone(stream_factory=factory).open()


def test_reading_a_closed_microphone_is_an_error(streams):
    with pytest.raises(MicrophoneError):
        make_mic(streams).read()


def test_a_device_that_stops_delivering_is_an_error_not_a_hang(streams):
    mic = make_mic(streams)
    mic.open()
    with pytest.raises(MicrophoneError):
        mic.read()
