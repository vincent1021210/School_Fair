"""本機同步：取餐號碼送到 Git，食物從 Google 試算表讀回這台電腦。"""

from __future__ import annotations

import csv
import io
import json
import os
import re
import sqlite3
import subprocess
import threading
import urllib.request
from datetime import datetime
from pathlib import Path
import tkinter as tk

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = Path(__file__).resolve().parent
DB_PATH = ROOT / "backend" / "data" / "orders.db"
MENU_PATH = APP_DIR / "menu.json"
ORDERS_PATH = APP_DIR / "git-data" / "orders.json"
SERVER_PATH = ROOT / "docs" / "server.json"
TUNNEL_LOG = APP_DIR / "tunnel.log"
TUNNEL_URL = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
SHEET_ID = "1dpzGutWsjvOU_yD2A0wen_Ht_acEPI1upcOnWhxBzQM"
SHEET_GID = "0"
SHEET_URLS = [
    f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv&gid={SHEET_GID}",
    f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq?tqx=out:csv&gid={SHEET_GID}",
]

STATUS_LABELS = {
    "preparing": "製作中",
    "pending": "待取餐",
    "ready": "可取餐",
    "done": "已取餐",
}

busy = threading.Lock()


def now_text() -> str:
    return datetime.now().strftime("%H:%M:%S")


def read_orders() -> list[dict]:
    if not DB_PATH.exists():
        return []
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            "SELECT number, items_json, total, status, estimated_minutes FROM orders ORDER BY id"
        ).fetchall()
    finally:
        conn.close()
    result = []
    for row in rows:
        items = json.loads(row["items_json"])
        result.append(
            {
                "number": row["number"],
                "status": STATUS_LABELS.get(row["status"], row["status"]),
                "items": "、".join(f"{item['name']}×{item['qty']}" for item in items),
                "total": row["total"],
                "estimatedMinutes": row["estimated_minutes"],
            }
        )
    return result


def write_json(path: Path, payload: dict) -> bool:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    previous = path.read_text(encoding="utf-8") if path.exists() else ""
    if previous == text:
        return False
    path.write_text(text, encoding="utf-8")
    return True


def git(*args: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env.setdefault("GIT_AUTHOR_NAME", "vincent1021210")
    env.setdefault("GIT_AUTHOR_EMAIL", "280907264+vincent1021210@users.noreply.github.com")
    env["GIT_COMMITTER_NAME"] = env["GIT_AUTHOR_NAME"]
    env["GIT_COMMITTER_EMAIL"] = env["GIT_AUTHOR_EMAIL"]
    return subprocess.run(
        ["git", *args],
        cwd=ROOT,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )


def read_tunnel_url() -> str | None:
    if not TUNNEL_LOG.exists():
        return None
    matches = TUNNEL_URL.findall(TUNNEL_LOG.read_text(encoding="utf-8", errors="ignore"))
    return matches[-1] if matches else None


def publish_server(url: str) -> str:
    payload = {"apiBase": url}
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    previous = SERVER_PATH.read_text(encoding="utf-8") if SERVER_PATH.exists() else ""
    if previous == text:
        return f"{now_text()} 外出網址沒有變化"
    SERVER_PATH.write_text(text, encoding="utf-8")
    relative = SERVER_PATH.relative_to(ROOT).as_posix()
    added = git("add", "--", relative)
    if added.returncode != 0:
        return f"無法暫存外出網址：{added.stderr.strip()}"
    committed = git("commit", "--only", "-m", "更新外出連線網址", "--", relative)
    if committed.returncode != 0:
        return f"無法提交外出網址：{committed.stderr.strip() or committed.stdout.strip()}"
    pushed = git("push", "origin", "HEAD")
    if pushed.returncode != 0:
        return f"外出網址已存檔，推送失敗：{pushed.stderr.strip()}"
    return f"{now_text()} 已推上外出網址"


def push_orders(numbers: list[dict]) -> str:
    previous_numbers = None
    if ORDERS_PATH.exists():
        try:
            previous_numbers = json.loads(ORDERS_PATH.read_text(encoding="utf-8")).get("numbers")
        except json.JSONDecodeError:
            previous_numbers = None
    if previous_numbers == numbers:
        return f"{now_text()} 取餐號碼沒有變化"
    ORDERS_PATH.parent.mkdir(parents=True, exist_ok=True)
    ORDERS_PATH.write_text(
        json.dumps(
            {"updatedAt": datetime.now().isoformat(timespec="seconds"), "numbers": numbers},
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    relative = ORDERS_PATH.relative_to(ROOT).as_posix()
    added = git("add", "--", relative)
    if added.returncode != 0:
        return f"無法暫存：{added.stderr.strip()}"
    committed = git("commit", "--only", "-m", "更新取餐號碼", "--", relative)
    if committed.returncode != 0:
        return f"無法提交：{committed.stderr.strip() or committed.stdout.strip()}"
    pushed = git("push", "origin", "HEAD")
    if pushed.returncode != 0:
        return f"已存檔，推送失敗：{pushed.stderr.strip()}"
    return f"{now_text()} 已把 {len(numbers)} 筆號碼推上 Git"


def fetch_sheet_csv() -> str:
    last_error = "讀不到試算表"
    for url in SHEET_URLS:
        try:
            with urllib.request.urlopen(url, timeout=20) as response:
                return response.read().decode("utf-8-sig")
        except Exception as exc:
            last_error = str(exc)
    raise RuntimeError(last_error)


def parse_food(csv_text: str) -> list[dict]:
    rows = list(csv.reader(io.StringIO(csv_text)))
    rows = [row for row in rows if any(cell.strip() for cell in row)]
    if not rows:
        return []
    header = [cell.strip() for cell in rows[0]]
    name_at = next((i for i, name in enumerate(header) if name in {"品項", "名稱", "食物", "餐點"}), None)
    price_at = next((i for i, name in enumerate(header) if name in {"價格", "售價", "單價", "元"}), None)
    if name_at is None or price_at is None:
        return []
    content_names = ("餐點內容", "內容一", "內容二", "內容三")
    point_indexes = [i for i, name in enumerate(header) if name in content_names]
    if not point_indexes:
        point_indexes = [
            i for i, name in enumerate(header) if i not in {name_at, price_at} and name
        ][:3]
    items = []
    body = rows[1:] if any(header) else rows
    for index, row in enumerate(body, start=1):
        if len(row) <= name_at or not row[name_at].strip():
            continue
        raw_price = row[price_at].strip() if len(row) > price_at else "0"
        digits = "".join(ch for ch in raw_price if ch.isdigit())
        points = [row[i].strip() for i in point_indexes if i < len(row) and row[i].strip()]
        tag = points[0] if len(points) == 1 else ""
        items.append(
            {
                "id": f"sheet-{index}",
                "name": row[name_at].strip(),
                "price": int(digits or "0"),
                "tag": tag,
                "category": "food",
                "points": [] if tag else points[:3],
            }
        )
    return items


def pull_food() -> str:
    items = parse_food(fetch_sheet_csv())
    if not items:
        return f"{now_text()} 試算表沒有食物品項"
    saved = json.loads(MENU_PATH.read_text(encoding="utf-8"))
    saved["updatedAt"] = datetime.now().isoformat(timespec="seconds")
    saved["source"] = "Google 試算表"
    saved["items"] = items
    write_json(MENU_PATH, saved)
    return f"{now_text()} 已讀取 {len(items)} 項食物"


class SyncApp:
    def __init__(self) -> None:
        self.root = tk.Tk()
        self.root.title("班級得來速同步")
        self.root.geometry("560x320")
        self.order_label = tk.Label(self.root, text="取餐號碼：尚未檢查", anchor="w", justify="left")
        self.food_label = tk.Label(self.root, text="食物：尚未讀取", anchor="w", justify="left", wraplength=520)
        self.order_label.pack(fill="x", padx=16, pady=(20, 8))
        self.food_label.pack(fill="x", padx=16, pady=8)
        tk.Label(
            self.root,
            text="取餐號碼每 10 秒檢查一次，有變動才推上 Git。\n食物每 1 分鐘讀取試算表「食物」分頁的品項和價格。\n外出網址有變動才寫進 Git。",
            justify="left",
        ).pack(fill="x", padx=16, pady=8)
        tk.Button(self.root, text="立即同步", command=self.sync_now).pack(pady=12)

    def set_order(self, text: str) -> None:
        self.root.after(0, lambda: self.order_label.config(text=text))

    def set_food(self, text: str) -> None:
        self.root.after(0, lambda: self.food_label.config(text=text))

    def sync_orders(self) -> None:
        if not busy.acquire(blocking=False):
            return
        try:
            message = push_orders(read_orders())
            url = read_tunnel_url()
            if url:
                message = f"{message}\n{publish_server(url)}"
            self.set_order(message)
        except Exception as exc:
            self.set_order(f"取餐號碼同步失敗：{exc}")
        finally:
            busy.release()

    def sync_food(self) -> None:
        try:
            self.set_food(pull_food())
        except Exception as exc:
            self.set_food(
                "食物讀取失敗。請把 Google 試算表改成「知道連結的任何人都能檢視」。"
                f"\n{exc}"
            )

    def sync_now(self) -> None:
        threading.Thread(target=self.sync_orders, daemon=True).start()
        threading.Thread(target=self.sync_food, daemon=True).start()

    def loop_orders(self) -> None:
        threading.Thread(target=self.sync_orders, daemon=True).start()
        self.root.after(10_000, self.loop_orders)

    def loop_food(self) -> None:
        threading.Thread(target=self.sync_food, daemon=True).start()
        self.root.after(60_000, self.loop_food)

    def run(self) -> None:
        self.loop_orders()
        self.loop_food()
        self.root.mainloop()


if __name__ == "__main__":
    SyncApp().run()
