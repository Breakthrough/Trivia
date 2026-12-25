# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright"]
# ///
"""Run the unit tests of tests/unit/ in a browser that has no window.

Examples:
  uv run scripts/run_tests.py             Run all tests. uv gets the package playwright.
  python scripts/run_tests.py             The same, when the package playwright is installed.
  python scripts/run_tests.py --headed    Show the browser window while the tests run.
  python scripts/run_tests.py --serve     Only serve the tests page, for a browser on this computer.

The script starts a small server for the repo folder on a free port. Then it opens tests/index.html
in Chromium and reads the results. The exit code is 0 when all tests pass and 1 when a test fails.

Chromium for Playwright must be installed:
  uv run --with playwright python -m playwright install chromium
"""

import argparse
import functools
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGE = "tests/index.html"

# The types that the system gives for these files are not always correct on Windows.
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
}


class Handler(SimpleHTTPRequestHandler):
    """Serves the repo folder. The tests page reads the folder list of tests/unit/ from it."""

    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, **TYPES}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        pass


def start_server(port):
    """Starts the server on this computer only and returns it. Port 0 selects a free port."""
    handler = functools.partial(Handler, directory=str(ROOT))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def run_page(url, headed, timeout):
    """Opens the tests page and returns its results and the errors of the page."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        sys.exit("The package playwright is missing. Use: uv run scripts/run_tests.py")
    errors = []
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(headless=not headed)
        except Exception as error:
            sys.exit(
                f"Chromium did not start: {error}\n"
                "Install it with: uv run --with playwright python -m playwright install chromium"
            )
        try:
            page = browser.new_page()
            page.on("pageerror", lambda error: errors.append(f"Page error: {error}"))
            page.on("console", lambda message: errors.append(f"Console error: {message.text}") if message.type == "error" else None)
            page.goto(url)
            page.wait_for_function("window.__results && window.__results.done", timeout=timeout * 1000)
            results = page.evaluate("window.__results")
        except Exception as error:
            errors.append(f"The tests page did not finish: {error}")
            results = None
        finally:
            browser.close()
    return results, errors


def report(results, errors):
    """Prints the results and returns True when all tests passed."""
    ok = not errors
    for error in errors:
        print(error)
    if results is None:
        return False
    for result in results["results"]:
        title = f"{result['file']}: {result['name']}"
        if not result["ok"]:
            print(f"FAIL  {title}\n      {result['error']}")
        for note in result["notes"]:
            print(f"NOTE  {title}\n      " + note.replace("\n", "\n      "))
    on_disk = sorted(path.name for path in (ROOT / "tests" / "unit").glob("*.test.js"))
    if sorted(results["files"]) != on_disk:
        print(f"The page ran {len(results['files'])} test files, but tests/unit/ has {len(on_disk)}.")
        ok = False
    print(f"{results['total']} tests in {len(results['files'])} files: {results['passed']} passed, {results['failed']} failed.")
    return ok and results["failed"] == 0 and results["total"] > 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run the unit tests in a browser that has no window.")
    parser.add_argument("--headed", action="store_true", help="show the browser window")
    parser.add_argument("--serve", action="store_true", help="only serve the tests page and wait")
    parser.add_argument("--port", type=int, default=0, help="the port of the server (default: a free port)")
    parser.add_argument("--timeout", type=int, default=120, help="the longest time for all tests, in seconds")
    args = parser.parse_args()

    server = start_server(args.port)
    url = f"http://127.0.0.1:{server.server_address[1]}/{PAGE}"
    if args.serve:
        print(f"Open {url} in a browser (Ctrl+C stops the server)")
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            print("Stopped.")
        sys.exit(0)
    passed = report(*run_page(url, args.headed, args.timeout))
    server.shutdown()
    sys.exit(0 if passed else 1)
