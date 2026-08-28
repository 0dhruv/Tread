#     1. Launch Chrome in Debug Mode:
#     The script cannot attach to a standard Chrome window. You must launch Chrome with the remote debugging flag enabled.
#     Close all existing Chrome windows first.

#     2. Run the command: 
#     & "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="C:\temp\chrome-debug"

#     3. Open Groww:
#     groww.in/futures-and-options/user/explore




import asyncio
import json
from datetime import datetime, timezone
import subprocess
import time
import requests
import websockets

# ---------------------------------------------------------------------
# CONFIG — adjust these two lines for your situation``
# ---------------------------------------------------------------------
CDP_HTTP_URL = "http://localhost:9222"      # Chrome's remote debugging port
TARGET_URL_SUBSTRING = "groww.in/futures-and-options/user/explore"                    # e.g. "example.com" — "" = first tab
LOG_FILE = "live_data_log.jsonl"             # local file, one JSON record per line

_next_id = 0


def next_id():
    global _next_id
    _next_id += 1
    return _next_id


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def emit(indices):
    """
    Print only useful live index data.
    """

    print("\033c", end="")       # clears terminal

    print("=" * 70)
    print("LIVE MARKET INDICES")
    print(datetime.now().strftime("%H:%M:%S"))
    print("=" * 70)

    print(
        f"{'INDEX':<15}"
        f"{'PRICE':>15}"
        f"{'CHANGE':>22}"
    )

    print("-" * 70)

    clean = []

    for item in indices:

        name = item["index"].strip()

        if not name:
            continue

        price = item["price"].strip()
        change = item["change"].strip()

        print(
            f"{name:<15}"
            f"{price:>15}"
            f"{change:>22}"
        )

        clean.append({
            "index": name,
            "price": price,
            "change": change
        })

        timestamp = datetime.now().isoformat()

        with open(LOG_FILE, "a", encoding="utf-8") as f:

            for item in clean:

                record = {
                    # "timestamp": timestamp,
                    "index": item["index"],
                    "price": float(item["price"].replace(",", "")),
                    "change": float(item["change"].split()[0].replace(",", "")),
                    "change_percent": float(
                        item["change"].split("(")[1]
                            .replace("%)", "")
                    )
                }

                f.write(json.dumps(record) + "\n")
                
                def push_to_ui(data):
                    try:
                        requests.post("http://localhost:8000/api/realtime/internal/push-indices", json=data, timeout=1)
                    except:
                        pass
                
                asyncio.get_event_loop().run_in_executor(None, push_to_ui, record)

async def send(ws, method, params=None):
    """Send one CDP command and wait for its matching response."""
    msg_id = next_id()
    await ws.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
    while True:
        raw = await ws.recv()
        data = json.loads(raw)
        if data.get("id") == msg_id:
            return data.get("result")
        # Non-matching messages here are early events fired before we
        # start the main listen loop; safe to ignore at this stage.


def find_target_ws_url():
    """Step 1: ask Chrome (over plain HTTP) which tabs are open, and pick one."""
    resp = requests.get(f"{CDP_HTTP_URL}/json")
    resp.raise_for_status()
    tabs = [t for t in resp.json() if t.get("type") == "page"]
    if not tabs:
        raise RuntimeError("No open Chrome tabs found. Is Chrome running with "
                            "--remote-debugging-port=9222 ?")

    if TARGET_URL_SUBSTRING:
        match = next((t for t in tabs if TARGET_URL_SUBSTRING in t.get("url", "")), None)
        if not match:
            urls = [t["url"] for t in tabs]
            raise RuntimeError(f"No tab matched '{TARGET_URL_SUBSTRING}'. Open tabs: {urls}")
    else:
        match = tabs[0]

    print(f"Attaching to tab: {match['url']}")
    return match["webSocketDebuggerUrl"]


# JS injected into the page (read-only observation, changes nothing).
# It watches the DOM for changes and reports each one by console.log-ing a
# tagged string, which we pick up on the Python side via the
# Runtime.consoleAPICalled event -- no modification of the page occurs.

OBSERVER_JS ="""
(() => {

    if (window.__indexObserverInstalled)
        return "already installed";

    window.__indexObserverInstalled = true;

    let previous = "";

    function collect() {

        const cards = document.querySelectorAll(
            "div.indexCard_mainLinkContainerDiv__Hnk3D"
        );

        const data = [];

        cards.forEach(card => {

            const spans = card.querySelectorAll("span");

            if (spans.length < 3)
                return;

            data.push({
                index: spans[0].innerText.trim(),
                price: spans[1].innerText.trim(),
                change: spans[2].innerText.trim()
            });

        });

        return data;
    }

    function publish() {

        const data = collect();

        const current = JSON.stringify(data);

        if (current === previous)
            return;

        previous = current;

        console.log(
            "INDEXDATA::" + current
        );

    }

    publish();

    const observer = new MutationObserver(() => {

        publish();

    });

    observer.observe(document.body, {

        subtree: true,
        childList: true,
        characterData: true

    });

    return "installed";

})();
"""

def start_chrome():
    """Starts Chrome with remote debugging and opens the target URL."""
    chrome_path = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
    port = 9222
    data_dir = r"C:\temp\chrome-debug"
    url = "https://groww.in/futures-and-options/user/explore"
    
    print("Starting Chrome...")
    process = subprocess.Popen([
        chrome_path,
        f"--remote-debugging-port={port}",
        f"--user-data-dir={data_dir}",
        url
    ])
    
    # Wait for Chrome CDP to become available
    for _ in range(15):
        try:
            resp = requests.get(f"http://localhost:{port}/json")
            if resp.status_code == 200:
                print("Chrome CDP is ready.")
                # Give the page a brief moment to load before attaching
                time.sleep(5) 
                return process
        except requests.ConnectionError:
            pass
        time.sleep(1)

    print("Warning: Chrome CDP might not be ready, continuing anyway...")
    return process



async def main():
    chrome_process = start_chrome()
    
    try:
        ws_url = find_target_ws_url()

        async with websockets.connect(ws_url, max_size=None) as ws:
            # Enable the CDP domains we need to *read* data. None of these
            # send input events, click, or navigate the page.
            await send(ws, "Runtime.enable")
            await send(ws, "Network.enable")   # lets us see WebSocket frames the page receives
            await send(ws, "DOM.enable")

            # One-time read of the current DOM text, just to confirm we're
            # attached to the right page.
            doc = await send(ws, "DOM.getDocument", {"depth": -1})
            print(f"Connected. Root node: {doc['root']['nodeName']}\n")

            result = await send(
                ws,
                "Runtime.evaluate",
                {
                    "expression": OBSERVER_JS,
                    "returnByValue": True,
                },
            )

            print("DOM observer status:", result.get("result", {}).get("value"))
            print(f"Logging to {LOG_FILE} and printing below. Press Ctrl+C to stop.\n")

            try:
                async for raw in ws:
                    data = json.loads(raw)
                    method = data.get("method")

                    # --- Source A: DOM changes (e.g. a price element's text updates) ---
                    if method == "Runtime.consoleAPICalled":
                        for arg in data["params"].get("args", []):
                            value = arg.get("value", "")

                            if not isinstance(value, str):
                                continue

                            if not value.startswith("INDEXDATA::"):
                                continue

                            indices = json.loads(value[len("INDEXDATA::"):])
                            emit(indices)

            except KeyboardInterrupt:
                print("\nStopped by user.")
                
    finally:
        # This guarantees Chrome closes even if an error occurs or you press Ctrl+C
        if chrome_process:
            print("\nClosing Chrome...")
            chrome_process.terminate()



if __name__ == "__main__":
    asyncio.run(main())