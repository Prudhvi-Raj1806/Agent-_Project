import pytest

import http.client
import io
import json

from client import HEARD_TIMEOUT_S, VedaClient, loopback_only


@pytest.mark.parametrize(
    "url, expected",
    [
        ("http://127.0.0.1:3000", "http://127.0.0.1:3000"),
        ("http://127.0.0.1:3000/", "http://127.0.0.1:3000"),
        ("http://localhost:3001", "http://localhost:3001"),
        ("http://[::1]:3000", "http://[::1]:3000"),
    ],
)
def test_a_server_on_this_pc_is_accepted(url, expected):
    assert loopback_only(url) == expected


@pytest.mark.parametrize(
    "url",
    [
        "https://example.com",
        "http://192.168.1.5:3000",
        "http://127.0.0.1.example.com:3000",
        "http://localhost@example.com",
        "ftp://127.0.0.1",
        "127.0.0.1:3000",
        "",
    ],
)
def test_anything_that_is_not_this_pc_is_refused(url):
    # What the listener hears must never be sent off this PC, whatever the environment says.
    with pytest.raises(ValueError):
        loopback_only(url)


class Reply(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeOpener:
    def __init__(self, reply=None, error=None):
        self.reply, self.error, self.timeouts = reply, error, []

    def open(self, request, timeout=None):
        self.timeouts.append(timeout)
        if self.error:
            raise self.error
        return Reply(json.dumps(self.reply).encode("utf-8"))


def client_with(opener) -> VedaClient:
    return VedaClient("http://127.0.0.1:3000", opener=opener)


def test_the_config_is_read_from_the_server():
    config = {"enabled": True, "muted": False, "phrases": ["hey veda"]}
    assert client_with(FakeOpener(reply=config)).fetch_config() == config


@pytest.mark.parametrize(
    "error",
    [
        OSError("connection refused"),
        http.client.IncompleteRead(b"part"),  # the server died in the middle of its answer
        http.client.BadStatusLine("garbage"),
        ValueError("not json"),
    ],
)
def test_any_failure_reading_the_config_reads_as_unreachable(error):
    assert client_with(FakeOpener(error=error)).fetch_config() is None


def test_a_config_that_is_not_an_object_reads_as_unreachable():
    assert client_with(FakeOpener(reply=["enabled"])).fetch_config() is None


def test_the_outcome_comes_back_once_veda_has_finished_speaking():
    assert client_with(FakeOpener(reply={"outcome": "reply"})).post_heard("what time is it") == "reply"


def test_an_answer_with_no_outcome_is_an_error():
    with pytest.raises(ValueError):
        client_with(FakeOpener(reply={})).post_heard("what time is it")


def test_the_listener_waits_longer_than_the_server_ever_runs():
    # The server follows a mission for up to 180 s, after the brain and a spoken hand-off, then speaks the result.
    assert HEARD_TIMEOUT_S >= 300
