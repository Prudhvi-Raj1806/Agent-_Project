"""Veda's wake word listener.

Holds this PC's microphone, transcribes speech locally, and when a sentence
starts with the wake phrase ("Hey Veda") hands the request to the Veda server,
which answers aloud. It listens only while the Veda server says it may
(Settings -> Voice), and releases the microphone the moment it may not or the
server cannot be reached. Audio and non-matching transcripts never leave this
process and are never written anywhere.

Run from the project root:  uv run --project services/listener python services/listener/server.py
Listens on 127.0.0.1 only (LISTENER_PORT, default 8881). VEDA_URL defaults to http://127.0.0.1:3000.
"""

import logging
import os
import socket
import threading
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path

import uvicorn
from fastapi import FastAPI

import tones
from audio import Microphone, MicrophoneError
from client import VedaClient
from loop import ListenerLoop
from segmenter import Segmenter
from supervise import run_guarded

HOST = "127.0.0.1"
PORT = int(os.environ.get("LISTENER_PORT", "8881"))
VEDA_URL = os.environ.get("VEDA_URL", "http://127.0.0.1:3000")
CONFIG_POLL_S = 2
MIC_RETRY_S = 5
LOG_FILE = Path(__file__).resolve().parents[2] / "data" / "logs" / "listener.log"

log = logging.getLogger("listener")


def setup_logging() -> None:
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=1, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)


client = VedaClient(VEDA_URL)
microphone = Microphone()
stopping = threading.Event()


def heard(text: str) -> str:
    # Release the microphone before Veda answers, so it never hears its own reply.
    microphone.close()
    return client.post_heard(text)


transcriber = None  # set once the speech model has loaded


def transcribe(segment) -> str:
    return transcriber.transcribe(segment) if transcriber is not None else ""


listener = ListenerLoop(transcribe=transcribe, heard=heard, tone=tones.play, now=time.monotonic)


def load_model() -> None:
    global transcriber
    try:
        from transcriber import Transcriber

        transcriber = Transcriber()
    except Exception as err:
        log.error("could not load the speech model: %s", err)
        listener.loading_failed(f"Could not load the speech model: {err}")
        return
    listener.ready()
    log.info("speech model ready")


def poll_config() -> None:
    """Asks the Veda server what to do every two seconds, and notes state changes in the log."""
    last = None
    while not stopping.is_set():
        listener.apply_config(client.fetch_config())
        health = listener.health()
        seen = (health["state"], health["wakeHits"], health["lastError"])
        if seen != last:
            log.info("state=%s wakeHits=%s lastError=%s", *seen)
            last = seen
        stopping.wait(CONFIG_POLL_S)


def capture() -> None:
    from vad import SpeechDetector

    detector = SpeechDetector()
    segmenter = Segmenter()
    try:
        capture_loop(detector, segmenter)
    finally:
        microphone.close()


def capture_loop(detector, segmenter) -> None:
    while not stopping.is_set():
        if not listener.mic_wanted:
            if microphone.is_open:
                microphone.close()
            stopping.wait(0.1)
            continue

        if not microphone.is_open:
            try:
                microphone.open()
            except MicrophoneError as err:
                listener.mic_failed(str(err))
                stopping.wait(MIC_RETRY_S)
                continue
            listener.mic_ok()
            segmenter.reset()
            detector.reset()

        try:
            frame = microphone.read()
        except MicrophoneError as err:
            microphone.close()
            listener.mic_failed(str(err))
            stopping.wait(MIC_RETRY_S)
            continue

        segment = segmenter.push(frame, detector.is_speech(frame))
        if segment is None:
            continue
        # Speech spoken while this transcribes waits in the microphone's queue and is read next, not lost.
        # When a request was sent, heard() closed the microphone; reopening it starts with nothing from before.
        listener.on_segment(segment)


def guarded_poll() -> None:
    def crashed(err: Exception) -> None:
        log.error("config polling crashed: %s", type(err).__name__)
        listener.apply_config(None)  # without a config it must not listen

    run_guarded(poll_config, stopping, on_crash=crashed)


def guarded_capture() -> None:
    def crashed(err: Exception) -> None:
        log.error("capture crashed: %s", type(err).__name__)
        microphone.close()
        listener.mic_failed("The listener hit an error and is restarting.")

    run_guarded(capture, stopping, on_crash=crashed)


app = FastAPI(title="Veda wake word listener")


@app.get("/health")
def health() -> dict:
    return listener.health()


def already_running() -> bool:
    """True when something already answers on the listener's port: a second copy must not open the microphone too."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.5)
        return probe.connect_ex((HOST, PORT)) == 0


def main() -> None:
    setup_logging()
    if already_running():
        log.info("another listener already holds %s:%s; this one is exiting", HOST, PORT)
        return
    log.info("starting on %s:%s, Veda server %s", HOST, PORT, VEDA_URL)
    threading.Thread(target=load_model, daemon=True, name="load_model").start()
    threading.Thread(target=guarded_poll, daemon=True, name="poll_config").start()
    threading.Thread(target=guarded_capture, daemon=True, name="capture").start()
    try:
        uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
    finally:
        stopping.set()
        microphone.close()


if __name__ == "__main__":
    main()
