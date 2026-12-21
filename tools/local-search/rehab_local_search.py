"""Local-only Rehab preview and explicit dsh search bridge (Python stdlib)."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import threading
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit, urlunsplit

API = "/__rehab/search"
STATUS = API + "/status"
ENGINES = frozenset({"ddg", "ddg-lite", "bing"})
MAX_BODY = 2048
WORKER_TIMEOUT = 12
MAX_OUTPUT = 65536
WORKER_ERROR_LIMIT = 16384
SENSITIVE = re.compile(
    r"""(?:https?://|data:|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?:\d[ +().-]?){9,}|
       (?:bearer|api[ _-]?key|password|secret|token|\u8eab\u4efd\u8bc1\u53f7|\u624b\u673a\u53f7|\u5bc6\u94a5|\u5bc6\u7801|\u4f4f\u5740|\u59d3\u540d|\u75c5\u5386\u53f7)\s*[:=\uff1a ]|
       \b(?:sk|ghp|xoxb|xoxp)[-_][A-Za-z0-9_-]{12,}|[A-Za-z0-9_-]{28,})""",
    re.I | re.X,
)
HOSTNAME = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}", re.I)
PRIVATE_SUFFIXES = frozenset({"localhost", "local", "internal", "home", "lan", "arpa", "onion", "invalid", "test", "example"})
CHILD_CODES = {
    "SEARCH_TIMEOUT": 504,
    "SEARCH_RATE_LIMITED": 429,
    "SEARCH_BLOCKED": 503,
    "SEARCH_CHALLENGE": 503,
    "SEARCH_NETWORK_ERROR": 502,
    "SEARCH_HTTP_ERROR": 502,
    "SEARCH_PROVIDER_UNSUPPORTED": 503,
    "SEARCH_UNAVAILABLE": 503,
    "DSH_RATE_LIMITED": 429,     "DSH_UNAVAILABLE": 503,     "DSH_TIMEOUT": 504,     "DSH_INVALID": 502,
    "SEARCH_BRIDGE_UNAVAILABLE": 503,
}


class BridgeError(Exception):
    def __init__(self, code: str, status: int = 502):
        self.code = code
        self.status = status
        super().__init__(code)


def unique_keys(pairs):
    value = {}
    for name, item in pairs:
        if name in value:
            raise ValueError("duplicate field")
        value[name] = item
    return value


def public_payload(payload):
    if not isinstance(payload, dict) or set(payload) != {"engine", "query", "maxResults"}:
        raise BridgeError("SEARCH_QUERY_INVALID", 400)
    engine, query, limit = payload["engine"], payload["query"], payload["maxResults"]
    if not isinstance(engine, str) or engine not in ENGINES or type(limit) is not int or not 1 <= limit <= 5:
        raise BridgeError("SEARCH_QUERY_INVALID", 400)
    if not isinstance(query, str) or not 1 <= len(query) <= 160 or any(
        ord(c) < 32 or ord(c) == 127 or c in "<>{}" or 0xD800 <= ord(c) <= 0xDFFF for c in query
    ):
        raise BridgeError("SEARCH_QUERY_INVALID", 400)
    query = " ".join(query.split())
    if not query or len(query.split(" ")) > 16 or SENSITIVE.search(query):
        raise BridgeError("SEARCH_QUERY_INVALID", 400)
    return {"engine": engine, "query": query, "maxResults": limit}


def public_url(value):
    if not isinstance(value, str) or len(value) > 2048 or any(ord(c) <= 32 or ord(c) == 127 or c in '\\"<>'
                                                                  for c in value):
        return ""
    try:
        value.encode("utf-8")
        parsed = urlsplit(value)
        host = (parsed.hostname or "").encode("idna").decode("ascii").rstrip(".").lower()
        if (parsed.scheme != "https" or parsed.username is not None or parsed.password is not None
                or parsed.port not in (None, 443) or not HOSTNAME.fullmatch(host)
                or host.rsplit(".", 1)[1] in PRIVATE_SUFFIXES):
            return ""
        # Do not return credential-bearing URL parameters from any provider.
        for item in parsed.query.split("&"):
            key = unquote(item.split("=", 1)[0])
            if re.search(r"(?:^|[_-])(?:key|token|secret|password|session|auth|signature)(?:$|[_-])|apikey|accesstoken", key, re.I):
                return ""
        return urlunsplit(("https", host, parsed.path or "/", parsed.query, ""))
    except (ValueError, UnicodeError):
        return ""


def tidy(value, limit):
    if not isinstance(value, str):
        return ""
    return " ".join("".join(
        ch if ord(ch) >= 32 and ord(ch) != 127 and not 0xD800 <= ord(ch) <= 0xDFFF else " "
        for ch in value[:limit * 2]
    ).split())[:limit]


def safe_output(value, max_results):
    if not isinstance(value, dict):
        raise BridgeError("SEARCH_HTTP_ERROR")
    code = value.get("code")
    if code is not None:
        if not isinstance(code, str) or code not in CHILD_CODES:
            raise BridgeError("SEARCH_HTTP_ERROR")
        raise BridgeError(code, CHILD_CODES[code])
    if not isinstance(value.get("results"), list):
        raise BridgeError("SEARCH_HTTP_ERROR")
    results, seen = [], set()
    for source in value["results"]:
        if not isinstance(source, dict):
            continue
        url = public_url(source.get("url"))
        if not url or url in seen:
            continue
        seen.add(url)
        results.append({"url": url, "title": tidy(source.get("title"), 300),
                        "snippet": tidy(source.get("snippet"), 800)})
        if len(results) >= max_results:
            break
    return results


def restricted_environment(state):
    path = str(state)
    env = {key: path for key in
           ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TMPDIR", "TEMP", "TMP", "XDG_CONFIG_HOME",
            "XDG_CACHE_HOME", "XDG_DATA_HOME")}
    for key in ("SystemRoot", "WINDIR"):
        if key in os.environ:
            env[key] = os.environ[key]
    return env


def run_worker(node, script, state, payload):
    if not node.is_file() or not script.is_file():
        raise BridgeError("SEARCH_BRIDGE_UNAVAILABLE", 503)
    raw = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
    try:
        proc = subprocess.Popen(
            [str(node), str(script)], cwd=state, env=restricted_environment(state), shell=False,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except OSError:
        raise BridgeError("SEARCH_BRIDGE_UNAVAILABLE", 503) from None

    captured = bytearray()
    exceeded = threading.Event()

    def pump(pipe, data, limit):
        count = 0
        try:
            while True:
                chunk = pipe.read(4096)
                if not chunk:
                    return
                count += len(chunk)
                if count > limit:
                    exceeded.set()
                    try:
                        proc.kill()
                    except OSError:
                        pass
                    return
                if data is not None:
                    data.extend(chunk)
        except OSError:
            pass

    def write_request():
        try:
            proc.stdin.write(raw)
        except OSError:
            pass
        finally:
            proc.stdin.close()

    readers = (
        threading.Thread(target=pump, args=(proc.stdout, captured, MAX_OUTPUT), daemon=True),
        threading.Thread(target=pump, args=(proc.stderr, None, WORKER_ERROR_LIMIT), daemon=True),
    )
    for reader in readers:
        reader.start()
    writer = threading.Thread(target=write_request, daemon=True)
    writer.start()
    deadline = time.monotonic() + WORKER_TIMEOUT
    try:
        proc.wait(timeout=max(0.01, deadline - time.monotonic()))
        for reader in readers:
            reader.join(timeout=max(0, deadline - time.monotonic()))
        if any(reader.is_alive() for reader in readers):
            raise BridgeError("SEARCH_TIMEOUT", 504)
        if exceeded.is_set():
            raise BridgeError("SEARCH_RESPONSE_TOO_LARGE", 502)
        try:
            response = json.loads(captured.decode("utf-8"), object_pairs_hook=unique_keys)
        except (UnicodeError, ValueError, RecursionError):
            raise BridgeError("SEARCH_HTTP_ERROR") from None
        code = response.get("code") if isinstance(response, dict) else None
        if proc.returncode != 0 and (not isinstance(code, str) or code not in CHILD_CODES):
            raise BridgeError("SEARCH_HTTP_ERROR")
        return safe_output(response, payload["maxResults"])
    except subprocess.TimeoutExpired:
        raise BridgeError("SEARCH_TIMEOUT", 504) from None
    finally:
        if proc.poll() is None:
            try:
                proc.kill()
                proc.wait(timeout=1)
            except (OSError, subprocess.TimeoutExpired):
                pass
        for pipe in (proc.stdout, proc.stderr):
            pipe.close()


class PreviewServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 12
    allow_reuse_address = True

    def __init__(self, port, directory, worker, node, state):
        self.directory = str(directory)
        self.worker, self.node, self.state = worker, node, state
        self.search_slot = threading.BoundedSemaphore(1)
        self.request_slots = threading.BoundedSemaphore(24)
        super().__init__(("127.0.0.1", port), PreviewHandler)

    def process_request(self, request, client_address):
        if not self.request_slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.request_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.request_slots.release()

    def handle_error(self, request, client_address):
        # Never dump request details (including query or child outputs).
        return

    @property
    def expected_host(self):
        return f"127.0.0.1:{self.server_port}"

    @property
    def expected_origin(self):
        return f"http://{self.expected_host}"

    @property
    def ready(self):
        return self.node.is_file() and self.worker.is_file()

    def search(self, payload):
        if not self.search_slot.acquire(blocking=False):
            raise BridgeError("SEARCH_RATE_LIMITED", 429)
        try:
            return run_worker(self.node, self.worker, self.state, payload)
        finally:
            self.search_slot.release()


class PreviewHandler(SimpleHTTPRequestHandler):
    server_version = "RehabLoopback/1"
    sys_version = ""
    timeout = 4

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=args[2].directory, **kwargs)

    def log_message(self, format, *args):
        return

    def parse_request(self):
        if not super().parse_request():
            return False
        if self.headers.get_all("Host", []) != [self.server.expected_host]:
            self.reply(403, {"code": "SEARCH_FORBIDDEN", "results": []})
            return False
        return True

    def _same_origin(self, *, post):
        site = self.headers.get_all("Sec-Fetch-Site", [])
        origin = self.headers.get_all("Origin", [])
        return (site == ["same-origin"]
                and (origin == [self.server.expected_origin] or (not post and not origin)))

    def reply(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, socket.timeout):
                pass

    def _api_path(self):
        try:
            return bool(re.match(r"^/__rehab(?:/|$)", unquote(urlsplit(self.path).path)))
        except ValueError:
            return True

    def do_GET(self):
        if self.path == STATUS:
            if not self._same_origin(post=False):
                return self.reply(403, {"code": "SEARCH_FORBIDDEN", "results": []})
            return self.reply(200, {"ready": self.server.ready})
        if self._api_path():
            return self.reply(405, {"code": "SEARCH_METHOD_NOT_ALLOWED", "results": []})
        return super().do_GET()

    def do_HEAD(self):
        if self._api_path():
            return self.reply(405, {"code": "SEARCH_METHOD_NOT_ALLOWED", "results": []})
        return super().do_HEAD()

    def do_OPTIONS(self):
        return self.reply(405, {"code": "SEARCH_METHOD_NOT_ALLOWED", "results": []})

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)
        return None

    def translate_path(self, path):
        directory = Path(self.directory).resolve()
        requested = Path(super().translate_path(path)).resolve()
        if not requested.is_relative_to(directory) or any(
                name.startswith(".") for name in requested.relative_to(directory).parts):
            # Fail closed; never follow a symlink out of the preview directory.
            raise PermissionError("invalid preview path")
        return str(requested)

    def versioned_static(self):
        path = self.path.split("?", 1)[0].lower()
        return path == "/" or path.endswith((".html", ".js", ".mjs", ".css"))

    def end_headers(self):
        if not self._api_path() and self.versioned_static():
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        try:
            if self.versioned_static() and "If-Modified-Since" in self.headers:
                del self.headers["If-Modified-Since"]
            return super().send_head()
        except (ValueError, PermissionError):
            self.send_error(HTTPStatus.NOT_FOUND)
            return None

    def do_POST(self):
        if self.path != API:
            return self.reply(404, {"code": "SEARCH_METHOD_NOT_ALLOWED", "results": []})
        if not self._same_origin(post=True):
            return self.reply(403, {"code": "SEARCH_FORBIDDEN", "results": []})
        if self.headers.get_all("Transfer-Encoding", []) or self.headers.get_all("Content-Encoding", []):
            return self.reply(400, {"code": "SEARCH_QUERY_INVALID", "results": []})
        media = self.headers.get_all("Content-Type", [])
        if len(media) != 1 or media[0].split(";", 1)[0].strip().lower() != "application/json":
            return self.reply(415, {"code": "SEARCH_QUERY_INVALID", "results": []})
        length = self.headers.get_all("Content-Length", [])
        if len(length) != 1 or not re.fullmatch(r"[0-9]{1,7}", length[0]):
            return self.reply(411, {"code": "SEARCH_QUERY_INVALID", "results": []})
        size = int(length[0])
        if not 0 < size <= MAX_BODY:
            return self.reply(413, {"code": "SEARCH_QUERY_INVALID", "results": []})
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                return self.reply(400, {"code": "SEARCH_QUERY_INVALID", "results": []})
            payload = public_payload(json.loads(raw.decode("utf-8"), object_pairs_hook=unique_keys))
            results = self.server.search(payload)
        except BridgeError as exc:
            return self.reply(exc.status, {"code": exc.code, "results": []})
        except (UnicodeError, ValueError, RecursionError, socket.timeout):
            return self.reply(400, {"code": "SEARCH_QUERY_INVALID", "results": []})
        return self.reply(200, {"results": results})


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--port", type=int, default=18773)
    cli.add_argument("--directory", required=True, type=Path)
    cli.add_argument("--worker", type=Path, default=Path(__file__).with_name("dsh_engine_worker.mjs"))
    cli.add_argument("--node", type=Path, default=Path(r"C:\Program Files\nodejs\node.exe"))
    args = cli.parse_args()
    directory = args.directory.resolve()
    worker, node = args.worker.resolve(), args.node.resolve()
    if not directory.is_dir() or not 0 <= args.port <= 65535:
        cli.error("Invalid preview directory or port")
    with tempfile.TemporaryDirectory(prefix="rehab-keyless-") as state:
        with PreviewServer(args.port, directory, worker, node, state) as server:
            print(f"Rehab loopback preview running on http://{server.expected_host}", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
