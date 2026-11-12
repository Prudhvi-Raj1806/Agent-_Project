import threading

from supervise import run_guarded


def test_a_body_that_returns_normally_runs_once():
    calls = []
    run_guarded(lambda: calls.append(1), threading.Event(), on_crash=lambda err: None, pause_s=0)
    assert calls == [1]


def test_a_crash_is_reported_and_the_body_runs_again():
    stop = threading.Event()
    calls, crashes = [], []

    def body():
        calls.append(1)
        if len(calls) < 3:
            raise RuntimeError("boom")

    run_guarded(body, stop, on_crash=lambda err: crashes.append(str(err)), pause_s=0)
    assert len(calls) == 3
    assert crashes == ["boom", "boom"]


def test_nothing_runs_once_stopped():
    stop = threading.Event()
    stop.set()
    calls = []
    run_guarded(lambda: calls.append(1), stop, on_crash=lambda err: None, pause_s=0)
    assert calls == []


def test_it_stops_retrying_when_stopped_during_the_pause():
    stop = threading.Event()
    calls = []

    def body():
        calls.append(1)
        stop.set()
        raise RuntimeError("boom")

    run_guarded(body, stop, on_crash=lambda err: None, pause_s=0)
    assert calls == [1]


def test_a_failing_crash_handler_does_not_end_the_loop():
    stop = threading.Event()
    calls = []

    def body():
        calls.append(1)
        if len(calls) < 2:
            raise RuntimeError("boom")

    def bad_handler(err):
        raise OSError("handler failed too")

    run_guarded(body, stop, on_crash=bad_handler, pause_s=0)
    assert len(calls) == 2
