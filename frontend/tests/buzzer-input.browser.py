"""Real Chrome regression; build first, then run with Python + Playwright.

Starts its own backend with disposable data and a test-only host code. Gameplay
uses the UI; Socket.IO frames are observed, never synthesized by this test.
CHROME_BIN may select a Chrome/Chromium executable.
"""

import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
PASSCODE = "disposable-browser-input-test"


def run():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    scratch = ROOT / ".context"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="buzzer-input-", dir=scratch) as data:
        with tempfile.TemporaryFile() as logs:
            server = subprocess.Popen(
                ["node", "backend/dist/index.js"], cwd=ROOT, stdout=logs, stderr=logs,
                env={**os.environ, "HOST": "127.0.0.1", "PORT": str(port),
                     "DATA_DIR": data, "HOST_PASSCODE": PASSCODE},
            )
            try:
                for _ in range(100):
                    try:
                        with urlopen(origin + "/api/health", timeout=0.2):
                            break
                    except OSError:
                        if server.poll() is not None:
                            raise RuntimeError("Isolated backend exited")
                        time.sleep(0.05)
                else:
                    raise RuntimeError("Isolated backend did not start")
                exercise(origin)
            finally:
                server.terminate()
                server.wait(timeout=10)


def exercise(origin):
    board_data = {"name": "Disposable input regression", "rounds": [{
        "id": "r1", "name": "Input", "pointValues": [100, 200, 300, 400, 500, 600],
        "categories": [{"id": "c1", "name": "Input", "questions": [
            {"id": f"q{n}", "value": n * 100, "clue": "Question", "response": "Answer"}
            for n in range(1, 7)
        ]}],
    }]}
    request = Request(origin + "/api/boards", json.dumps(board_data).encode(),
                      {"Content-Type": "application/json", "X-Host-Passcode": PASSCODE})
    with urlopen(request) as response:
        board = json.load(response)
    diagnostics = []

    def observe(page):
        events = {"sent": [], "received": []}

        def record(direction, payload):
            if not isinstance(payload, str):
                return
            for packet in payload.split("\x1e"):
                if packet.startswith("42"):
                    events[direction].append(json.loads(packet[2:]))

        def websocket(ws):
            ws.on("framesent", lambda payload: record("sent", payload))
            ws.on("framereceived", lambda payload: record("received", payload))

        page.on("websocket", websocket)
        page.on("request", lambda req: record("sent", req.post_data)
                if "/socket.io/" in req.url and req.method == "POST" else None)
        page.on("response", lambda res: record("received", res.text())
                if "/socket.io/" in res.url and "transport=polling" in res.url
                and res.request.method == "GET" else None)
        page.on("pageerror", lambda error: diagnostics.append(str(error)))
        page.on("console", lambda message: diagnostics.append(message.text)
                if message.type in ("warning", "error") else None)
        return events

    with sync_playwright() as playwright:
        chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome")
        browser = playwright.chromium.launch(headless=True, **({"executable_path": chrome} if chrome else {}))
        try:
            desktop = browser.new_context(viewport={"width": 1440, "height": 1000})
            host = desktop.new_page()
            host.add_init_script(f"localStorage.setItem('jeopardy:hostPasscode', {json.dumps(PASSCODE)})")
            host_events = observe(host)
            host.goto(f"{origin}/host/{board['id']}")
            tv_link = host.get_by_role("link", name="Табло ↗")
            expect(tv_link).to_be_visible()
            room = tv_link.get_attribute("href").rsplit("/", 1)[1]

            touch_context = browser.new_context(viewport={"width": 390, "height": 844},
                                                is_mobile=True, has_touch=True)
            touch = touch_context.new_page()
            touch_events = observe(touch)
            keyboard = desktop.new_page()
            keyboard_events = observe(keyboard)
            for page, name in [(touch, "Touch"), (keyboard, "Keyboard")]:
                page.goto(f"{origin}/buzz/{room}")
                page.get_by_role("textbox", name="Ваше имя").fill(name)
                page.get_by_role("button", name="Войти в игру", exact=True).click()
                expect(page.get_by_text("Ожидание…", exact=True)).to_be_visible()
            host.get_by_role("button", name="Начать игру", exact=True).click()

            def wait_for(predicate):
                for _ in range(250):
                    if predicate():
                        return
                    host.wait_for_timeout(20)
                raise AssertionError("Timed out waiting for observed server state")

            def latest_state():
                return next((event[1] for event in reversed(host_events["received"])
                             if event[0] == "game:state"), {})

            def stats(name):
                return next((player.get("stats", {}) for player in latest_state().get("players", [])
                             if player["name"] == name), {})

            def buzz_count(events):
                return sum(event[0] == "buzz" for event in events["sent"])

            def winners():
                return sum(event[0] == "buzz:winner" for event in host_events["received"])

            host.get_by_role("button", name="100", exact=True).click()
            for expected in [1, 2]:
                touch.get_by_role("button", name="Ждите…", exact=True).tap()
                expect(touch.get_by_text("Рано!", exact=True)).to_be_visible()
                expect(touch.get_by_role("button", name="Ждите…", exact=True)).to_be_visible()
                wait_for(lambda: stats("Touch").get("earlyBuzzes", 0) >= expected)
            assert buzz_count(touch_events) == 2, touch_events["sent"]
            assert stats("Touch")["earlyBuzzes"] == 2, stats("Touch")
            assert not diagnostics, diagnostics

            # A held Enter in the armed state must not generate repeat buzzes.
            armed = keyboard.get_by_role("button", name="Ждите…", exact=True)
            armed.focus()
            keyboard.keyboard.down("Enter")
            for _ in range(5):
                keyboard.keyboard.down("Enter")
            keyboard.keyboard.up("Enter")
            expect(armed).to_be_visible()
            wait_for(lambda: stats("Keyboard").get("earlyBuzzes", 0) >= 1)
            assert buzz_count(keyboard_events) == 1, keyboard_events["sent"]

            for value, page, events, mode in [
                (100, touch, touch_events, "touch"),
                (200, keyboard, keyboard_events, "mouse"),
                (300, keyboard, keyboard_events, "Enter"),
                (400, keyboard, keyboard_events, "Space"),
                (500, keyboard, keyboard_events, "assistive"),
                (600, touch, touch_events, "touch-rejoin"),
            ]:
                if value != 100:
                    host.get_by_role("button", name=str(value), exact=True).click()
                if mode == "touch-rejoin":
                    page.reload()
                    expect(page.get_by_role("button", name="Ждите…", exact=True)).to_be_visible()
                    assert page.get_by_role("textbox", name="Ваше имя").count() == 0
                host.get_by_role("button", name="Открыть кнопки", exact=True).click()
                pad = page.get_by_role("button", name="ОТВЕТИТЬ!", exact=True)
                expect(pad).to_be_visible()
                before_buzz, before_winners = buzz_count(events), winners()
                if mode.startswith("touch"):
                    pad.tap()
                elif mode == "mouse":
                    box = pad.bounding_box()
                    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
                    page.mouse.down()
                    wait_for(lambda: buzz_count(events) > before_buzz)
                    page.mouse.up()
                elif mode == "assistive":
                    pad.evaluate("button => button.click()")
                else:
                    pad.press(mode)
                expect(page.get_by_text("ВЫ ПЕРВЫЙ!", exact=True)).to_be_visible()
                host.wait_for_timeout(100)  # Include compatibility click after pointer release.
                assert buzz_count(events) == before_buzz + 1, (mode, events["sent"])
                assert winners() == before_winners + 1, (mode, host_events["received"])
                assert not diagnostics, diagnostics
                host.get_by_role("button", name="Закрыть вопрос", exact=True).click()
            assert stats("Touch")["earlyBuzzes"] == 2
            assert stats("Touch")["buzzes"] == 2
            assert stats("Keyboard")["earlyBuzzes"] == 1
            assert stats("Keyboard")["buzzes"] == 4
            print("PASS: 2 early taps = 2 stats; touch/mouse/Enter/Space/assistive/rejoin = 1 buzz + 1 winner each; no console warnings or JS errors")
        finally:
            browser.close()


if __name__ == "__main__":
    run()