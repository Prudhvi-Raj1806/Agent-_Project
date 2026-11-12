import pytest

from client import loopback_only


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
