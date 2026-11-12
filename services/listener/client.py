"""The listener's two calls to the Veda server on this PC. Standard library only."""

import json
import urllib.error
import urllib.request
from urllib.parse import urlsplit

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
CONFIG_TIMEOUT_S = 2
# The server follows a Hermes mission for up to 180 s, after the brain and a spoken hand-off, then speaks the result.
HEARD_TIMEOUT_S = 300


def loopback_only(url: str) -> str:
    """Returns the server address without a trailing slash, or raises: heard text never leaves this PC."""
    parts = urlsplit(url)
    if parts.scheme != "http" or parts.hostname not in LOOPBACK_HOSTS or parts.username is not None:
        raise ValueError("The Veda server address must be http on this PC (127.0.0.1 or localhost).")
    return f"http://{parts.netloc}"


class VedaClient:
    def __init__(self, base_url: str, opener=None) -> None:
        self._base = loopback_only(base_url)
        # Never route a local call through a system proxy.
        self._opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def fetch_config(self) -> dict | None:
        """What the server says the listener may do, or None when it cannot be reached."""
        try:
            with self._opener.open(f"{self._base}/api/voice/wake-config", timeout=CONFIG_TIMEOUT_S) as res:
                body = json.loads(res.read().decode("utf-8"))
            return body if isinstance(body, dict) else None
        except Exception:
            # Any failure, including a server that dies halfway through its answer (IncompleteRead is not an OSError),
            # means "unreachable": the listener must never keep listening on a config it could not confirm.
            return None

    def post_heard(self, text: str) -> str:
        """Hands one request to Veda and returns its outcome once Veda has finished speaking. Raises on failure."""
        request = urllib.request.Request(
            f"{self._base}/api/voice/heard",
            data=json.dumps({"text": text}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with self._opener.open(request, timeout=HEARD_TIMEOUT_S) as res:
            body = json.loads(res.read().decode("utf-8"))
        outcome = body.get("outcome") if isinstance(body, dict) else None
        if not isinstance(outcome, str):
            raise ValueError("The Veda server sent no outcome.")
        return outcome
