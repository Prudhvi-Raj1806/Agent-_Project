"""Keeps a background thread alive: one unexpected error must not leave the microphone open or the config frozen."""

import threading
from typing import Callable


def run_guarded(
    body: Callable[[], None],
    stop: threading.Event,
    on_crash: Callable[[Exception], None],
    pause_s: float = 5.0,
) -> None:
    """Runs `body`. If it raises, tells `on_crash`, waits `pause_s`, and runs it again, until `stop` is set.

    A body that returns normally ends the loop. A crash handler that fails is ignored: the retry still happens.
    """
    while not stop.is_set():
        try:
            body()
            return
        except Exception as err:
            try:
                on_crash(err)
            except Exception:
                pass
            if stop.wait(pause_s):
                return
