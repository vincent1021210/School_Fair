"""班級得來速：訂單、幾何特徵比對與等待時間排程。"""

from __future__ import annotations

import json
import math
import os
import re
import secrets
import sqlite3
import tempfile
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from flask import Flask, abort, jsonify, request, send_file
from flask_cors import CORS

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = Path(os.environ.get("ORDER_DB", str(DATA_DIR / "orders.db")))
SHEET_WEBAPP = (
    "https://script.google.com/macros/s/"
    "AKfycbxPKVrWr8lkGI2FNFlijSLfEVZT73L0_VckDX3miZGhkLNlXQGNpvdssfpH1loSS0p0Rg/exec"
)
SHEET_SYNC = os.environ.get("SHEET_SYNC", "1") != "0"
SHEET_PULL_SEC = 20
TAIPEI = timezone(timedelta(hours=8))
_sheet_lock = threading.Lock()
_sheet_pull_guard = threading.Lock()
_catalog_lock = threading.Lock()
_sheet_items: list[dict] | None = None
_kept_sold: dict[str, int] = {}
_kept_codes: set[str] = set()
_last_sheet_pull = 0.0

FEATURE_VERSION = 1
FEATURE_DIM = 16
MINUTES_PER_AHEAD = 2
BASE_PREP_MINUTES = 2
MATCH_THRESHOLD = 0.10
LOOSE_THRESHOLD = 0.22
# 嘴巴開合、左右轉頭、深度估計會隨姿勢變動，權重調低。
FEATURE_WEIGHTS = [1.0, 0.3, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.3, 0.3, 0.3, 1.0, 0.3]
DECAY_INTERVAL_SEC = 60

# 製作中、待取餐可被掃臉找回；可取餐仍未取走，一併納入，避免倒數結束後反而查不到。
LOOKUP_STATUSES = ("preparing", "pending", "ready")
ACTIVE_QUEUE_STATUSES = ("preparing", "pending")
DECAY_STATUSES = ("preparing", "pending")

STATUS_LABELS = {
    "preparing": "製作中",
    "pending": "待取餐",
    "ready": "可取餐",
    "done": "已取餐",
}

CATEGORIES = [
    {"id": "food", "name": "食物"},
    {"id": "live", "name": "即時明細"},
    {"id": "kept", "name": "留存明細"},
]

MENU = [
    {"id": "chicken", "name": "香酥雞排", "price": 60, "tag": "熱門", "category": "food"},
    {"id": "sweet_potato", "name": "地瓜球", "price": 40, "tag": "", "category": "food"},
    {"id": "takoyaki", "name": "章魚燒", "price": 50, "tag": "", "category": "food"},
    {"id": "noodles", "name": "日式炒麵", "price": 55, "tag": "", "category": "food"},
    {"id": "fried_instant_noodles", "name": "炒泡麵", "price": 50, "tag": "", "category": "food"},
    {"id": "hotdog", "name": "美式熱狗", "price": 35, "tag": "", "category": "food"},
    {"id": "milk_tea", "name": "珍珠奶茶", "price": 45, "tag": "飲料", "category": "food"},
    {"id": "cola", "name": "可樂", "price": 25, "tag": "飲料", "category": "food"},
    {"id": "ice", "name": "霜淇淋", "price": 30, "tag": "", "category": "food"},
]
MENU_FILE = BASE_DIR.parent / "本機同步" / "menu.json"


def current_catalog() -> tuple[list[dict], list[dict]]:
    """已從試算表讀到菜單時，以試算表為準；否則用上次存下的 menu.json。"""
    with _catalog_lock:
        if _sheet_items is not None:
            return CATEGORIES, _sheet_items
    if not SHEET_SYNC:
        return CATEGORIES, MENU
    if MENU_FILE.exists():
        try:
            saved = json.loads(MENU_FILE.read_text(encoding="utf-8"))
            items = saved.get("items")
            categories = saved.get("categories") or CATEGORIES
            if isinstance(items, list) and items:
                return categories, items
        except (OSError, json.JSONDecodeError):
            pass
    return CATEGORIES, []


def current_menu_by_id() -> dict[str, dict]:
    _, items = current_catalog()
    return {item["id"]: item for item in items if isinstance(item, dict) and item.get("id")}

app = Flask(__name__)
CORS(app)
db_lock = threading.Lock()
_scheduler_started = False


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with db_lock:
        conn = connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    number TEXT UNIQUE NOT NULL,
                    items_json TEXT NOT NULL,
                    total INTEGER NOT NULL,
                    features_json TEXT,
                    feature_version INTEGER,
                    status TEXT NOT NULL,
                    estimated_minutes INTEGER NOT NULL,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                """
            )
            row = conn.execute("SELECT value FROM meta WHERE key = 'last_decay'").fetchone()
            if row is None:
                conn.execute(
                    "INSERT INTO meta (key, value) VALUES ('last_decay', ?)",
                    (str(time.time()),),
                )
            ensure_image_codes(conn)
            conn.commit()
        finally:
            conn.close()


def ensure_image_codes(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(orders)")}
    if "image_code" not in columns:
        conn.execute("ALTER TABLE orders ADD COLUMN image_code TEXT")
    missing = conn.execute(
        "SELECT id FROM orders WHERE image_code IS NULL OR image_code = ''"
    ).fetchall()
    for row in missing:
        conn.execute(
            "UPDATE orders SET image_code = ? WHERE id = ?",
            (new_image_code(conn), row["id"]),
        )


def new_image_code(conn: sqlite3.Connection) -> str:
    while True:
        code = secrets.token_hex(3).upper()
        taken = conn.execute("SELECT 1 FROM orders WHERE image_code = ?", (code,)).fetchone()
        if taken is None:
            return code


def canonical_number(value: object) -> str:
    digits = "".join(ch for ch in str(value or "") if ch.isdigit()).lstrip("0")
    if not digits:
        return ""
    return f"{int(digits):03d}"


def next_number(conn: sqlite3.Connection) -> str:
    current = 0
    for row in conn.execute("SELECT number FROM orders"):
        digits = "".join(ch for ch in str(row["number"]) if ch.isdigit())
        if digits:
            current = max(current, int(digits))
    return f"{current + 1:03d}"


def ahead_count(conn: sqlite3.Connection, order_id: int) -> int:
    row = conn.execute(
        f"""
        SELECT COUNT(*) AS n FROM orders
        WHERE id < ? AND status IN ({",".join("?" * len(ACTIVE_QUEUE_STATUSES))})
        """,
        (order_id, *ACTIVE_QUEUE_STATUSES),
    ).fetchone()
    return int(row["n"])


def serialize_order(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    _, catalog = current_catalog()
    groups = {item["name"]: item.get("group") or "" for item in catalog if isinstance(item, dict)}
    items = [{**item, "group": groups.get(item["name"], "")} for item in json.loads(row["items_json"])]
    return {
        "id": row["id"],
        "number": row["number"],
        "imageCode": row["image_code"],
        "items": items,
        "total": row["total"],
        "status": row["status"],
        "statusLabel": STATUS_LABELS.get(row["status"], row["status"]),
        "estimatedMinutes": row["estimated_minutes"],
        "ahead": ahead_count(conn, row["id"]),
        "hasFeatures": row["features_json"] is not None,
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def parse_features(payload: dict) -> list[float] | None:
    raw = payload.get("features", None)
    if raw is None:
        return None
    if payload.get("featureVersion") not in (None, FEATURE_VERSION):
        raise ValueError("不支援的特徵版本")
    if not isinstance(raw, list) or len(raw) != FEATURE_DIM:
        raise ValueError(f"特徵向量長度必須為 {FEATURE_DIM}")
    values: list[float] = []
    for item in raw:
        if isinstance(item, bool) or not isinstance(item, (int, float)):
            raise ValueError("特徵必須是數值")
        number = float(item)
        if not math.isfinite(number):
            raise ValueError("特徵包含無效數值")
        values.append(round(number, 6))
    return values


def normalize_items(payload: dict) -> tuple[list[dict], int]:
    raw_items = payload.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        raise ValueError("請至少選擇一項餐點")
    merged: dict[str, int] = {}
    for entry in raw_items:
        if not isinstance(entry, dict):
            raise ValueError("餐點格式不正確")
        item_id = entry.get("id")
        qty = entry.get("qty")
        menu_by_id = current_menu_by_id()
        if item_id not in menu_by_id:
            raise ValueError("菜單中沒有這個品項")
        if isinstance(qty, bool) or not isinstance(qty, int) or qty < 1 or qty > 20:
            raise ValueError("數量必須介於 1 到 20")
        merged[item_id] = merged.get(item_id, 0) + qty
        if merged[item_id] > 20:
            raise ValueError("單一品項數量不可超過 20")
    items = []
    total = 0
    menu_by_id = current_menu_by_id()
    for item_id, qty in merged.items():
        menu_item = menu_by_id[item_id]
        line_total = menu_item["price"] * qty
        total += line_total
        items.append(
            {
                "id": item_id,
                "name": menu_item["name"],
                "price": menu_item["price"],
                "qty": qty,
                "lineTotal": line_total,
            }
        )
    return items, total


def distance(left: list[float], right: list[float]) -> float:
    return math.sqrt(sum(w * (a - b) ** 2 for w, a, b in zip(FEATURE_WEIGHTS, left, right)))


def apply_decay(extra_steps: int = 0) -> int:
    """依經過的時間減少等待分鐘；extra_steps 供測試頁立刻再減 1 分鐘。"""
    now = time.time()
    with db_lock:
        conn = connect()
        try:
            row = conn.execute("SELECT value FROM meta WHERE key = 'last_decay'").fetchone()
            last = float(row["value"]) if row else now
            elapsed_steps = int((now - last) // DECAY_INTERVAL_SEC)
            steps = elapsed_steps + max(0, extra_steps)
            if steps <= 0:
                return 0
            rows = conn.execute(
                f"""
                SELECT id, estimated_minutes, status FROM orders
                WHERE status IN ({",".join("?" * len(DECAY_STATUSES))})
                """,
                DECAY_STATUSES,
            ).fetchall()
            for item in rows:
                remaining = max(0, int(item["estimated_minutes"]) - steps)
                status = "ready" if remaining == 0 else item["status"]
                conn.execute(
                    """
                    UPDATE orders
                    SET estimated_minutes = ?, status = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (remaining, status, now, item["id"]),
                )
            new_last = last + elapsed_steps * DECAY_INTERVAL_SEC
            if extra_steps:
                new_last = max(new_last, now)
            conn.execute(
                "UPDATE meta SET value = ? WHERE key = 'last_decay'",
                (str(new_last),),
            )
            conn.commit()
            return len(rows)
        finally:
            conn.close()


def maybe_decay() -> None:
    apply_decay(0)


def fetch_sheet(action: str) -> dict:
    sheet_request = urllib.request.Request(
        f"{SHEET_WEBAPP}?action={action}",
        headers={"User-Agent": "school-fair"},
    )
    with urllib.request.urlopen(sheet_request, timeout=40) as response:
        parsed = json.loads(response.read().decode("utf-8", "replace"))
    if not isinstance(parsed, dict) or parsed.get("error"):
        raise RuntimeError(str(parsed))
    return parsed


def menu_from_sheet(payload: dict) -> list[dict]:
    raw_items = payload.get("items")
    if not isinstance(raw_items, list):
        raise RuntimeError("菜單格式不正確")
    known = {item["name"]: item["id"] for item in MENU}
    items = []
    for row in raw_items:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip()
        if not name:
            continue
        note = str(row.get("note") or "").strip()
        price = row.get("price") or 0
        try:
            price = int(float(price))
        except (TypeError, ValueError):
            price = 0
        try:
            limit = max(int(float(row["limit"])), 0) if row.get("limit") not in (None, "") else None
        except (TypeError, ValueError):
            limit = None
        items.append(
            {
                "id": known.get(name, name),
                "name": name,
                "price": price,
                "tag": note,
                "category": "food",
                "limit": limit,
                "group": str(row.get("group") or "").strip(),
                "remark": str(row.get("remark") or "").strip(),
            }
        )
    return items


def remember_kept(raw_orders: list, catalog: list[dict]) -> None:
    global _kept_sold, _kept_codes
    sold: dict[str, int] = {}
    codes: set[str] = set()
    for raw in raw_orders:
        if not isinstance(raw, dict):
            continue
        code = str(raw.get("圖片代碼") or "").strip()
        if code:
            codes.add(code)
        items, _ = items_from_sheet(raw.get("餐點明細"), raw.get("金額"), catalog)
        for item in items:
            sold[item["name"]] = sold.get(item["name"], 0) + int(item["qty"])
    with _catalog_lock:
        _kept_sold = sold
        _kept_codes = codes


def sold_counts(conn: sqlite3.Connection) -> dict[str, int]:
    """留存名係已賣出的份數，加上本機剛點、還沒寫進留存名係的訂單。"""
    with _catalog_lock:
        sold = dict(_kept_sold)
        codes = set(_kept_codes)
    for row in conn.execute("SELECT items_json, image_code FROM orders").fetchall():
        if row["image_code"] and row["image_code"] in codes:
            continue
        for item in json.loads(row["items_json"]):
            sold[item["name"]] = sold.get(item["name"], 0) + int(item["qty"])
    return sold


def with_remaining(items: list[dict], sold: dict[str, int]) -> list[dict]:
    result = []
    for item in items:
        limit = item.get("limit")
        remaining = None if limit is None else max(int(limit) - sold.get(item["name"], 0), 0)
        result.append({**item, "remaining": remaining})
    return result


def over_limit(items: list[dict], sold: dict[str, int]) -> str | None:
    by_id = current_menu_by_id()
    for item in items:
        limit = by_id.get(item["id"], {}).get("limit")
        if limit is None:
            continue
        left = max(int(limit) - sold.get(item["name"], 0), 0)
        if item["qty"] > left:
            return f"{item['name']} 已售完" if left == 0 else f"{item['name']} 只剩 {left} 份"
    return None


def remember_menu(items: list[dict]) -> None:
    global _sheet_items
    with _catalog_lock:
        _sheet_items = items
    saved = {"updatedAt": datetime.now().isoformat(timespec="seconds"), "source": "Google 試算表", "categories": CATEGORIES, "items": items}
    MENU_FILE.parent.mkdir(parents=True, exist_ok=True)
    MENU_FILE.write_text(json.dumps(saved, ensure_ascii=False, indent=2), encoding="utf-8")


def parse_sheet_time(value: object) -> float | None:
    text = str(value or "").strip()
    if not text:
        return None
    if text.endswith("Z"):
        for fmt in ("%Y-%m-%dT%H:%M:%S.%fZ", "%Y-%m-%dT%H:%M:%SZ"):
            try:
                return datetime.strptime(text, fmt).replace(tzinfo=timezone.utc).timestamp()
            except ValueError:
                continue
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=TAIPEI).timestamp()
        except ValueError:
            continue
    return None


def items_from_sheet(label: object, total: object, catalog: list[dict]) -> tuple[list[dict], int]:
    try:
        amount = int(float(total or 0))
    except (TypeError, ValueError):
        amount = 0
    by_name = {item["name"]: item for item in catalog}
    parsed = []
    for piece in re.split(r"[、,，]", str(label or "")):
        piece = piece.strip()
        if not piece:
            continue
        match = re.fullmatch(r"(.+?)\s*[×xX*]\s*(\d+)", piece)
        if match:
            name, qty = match.group(1).strip(), int(match.group(2))
        else:
            name, qty = piece, 1
        menu_item = by_name.get(name)
        price = int(menu_item["price"]) if menu_item else 0
        parsed.append(
            {
                "id": menu_item["id"] if menu_item else name,
                "name": name,
                "price": price,
                "qty": qty,
                "lineTotal": price * qty,
            }
        )
    if not parsed:
        parsed = [{"id": "sheet", "name": str(label or "餐點"), "price": amount, "qty": 1, "lineTotal": amount}]
    elif amount and sum(item["lineTotal"] for item in parsed) == 0 and len(parsed) == 1:
        parsed[0]["lineTotal"] = amount
        parsed[0]["price"] = amount // max(int(parsed[0]["qty"]), 1)
    return parsed, amount


def apply_live_orders(raw_orders: list, catalog: list[dict]) -> None:
    now = time.time()
    with db_lock:
        conn = connect()
        try:
            local = conn.execute("SELECT * FROM orders").fetchall()
            by_code = {row["image_code"]: row for row in local if row["image_code"]}
            by_number = {canonical_number(row["number"]): row for row in local}
            seen: set[int] = set()
            for raw in raw_orders:
                if not isinstance(raw, dict):
                    continue
                number = canonical_number(raw.get("號碼"))
                code = str(raw.get("圖片代碼") or "").strip()
                if not number and not code:
                    continue
                row = by_code.get(code) if code else None
                if row is None and number:
                    row = by_number.get(number)
                picked = str(raw.get("是否拿餐") or "").strip() == "是"
                items, total = items_from_sheet(raw.get("餐點明細"), raw.get("金額"), catalog)
                created = parse_sheet_time(raw.get("點餐時間"))
                items_json = json.dumps(items, ensure_ascii=False)
                if row is None:
                    status = "done" if picked else "preparing"
                    minutes = 0 if picked else BASE_PREP_MINUTES
                    stored_number = number or next_number(conn)
                    conn.execute(
                        """
                        INSERT INTO orders (
                            number, items_json, total, features_json, feature_version,
                            status, estimated_minutes, created_at, updated_at, image_code
                        ) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)
                        """,
                        (stored_number, items_json, total, status, minutes, created or now, now, code or None),
                    )
                    continue
                seen.add(row["id"])
                status = "done" if picked else row["status"]
                minutes = 0 if picked else row["estimated_minutes"]
                if not picked and row["status"] == "done" and now - float(row["updated_at"]) > 45:
                    status = "ready"
                    minutes = 0
                conn.execute(
                    """
                    UPDATE orders
                    SET number = ?, items_json = ?, total = ?, status = ?,
                        estimated_minutes = ?, created_at = ?, image_code = ?
                    WHERE id = ?
                    """,
                    (
                        number or row["number"],
                        items_json,
                        total,
                        status,
                        minutes,
                        created or row["created_at"],
                        code or row["image_code"],
                        row["id"],
                    ),
                )
            for row in local:
                if row["id"] in seen or now - float(row["created_at"]) < 90:
                    continue
                conn.execute("DELETE FROM orders WHERE id = ?", (row["id"],))
            conn.commit()
        finally:
            conn.close()


def pull_sheet_database() -> None:
    if not SHEET_SYNC:
        return
    menu_payload = fetch_sheet("menu")
    live_payload = fetch_sheet("live")
    kept_payload = fetch_sheet("kept")
    items = menu_from_sheet(menu_payload)
    remember_menu(items)
    raw_orders = live_payload.get("orders")
    if not isinstance(raw_orders, list):
        raise RuntimeError("訂單格式不正確")
    apply_live_orders(raw_orders, items)
    kept_orders = kept_payload.get("orders")
    if isinstance(kept_orders, list):
        remember_kept(kept_orders, items)


def maybe_pull_sheet() -> None:
    global _last_sheet_pull
    if not SHEET_SYNC or time.time() - _last_sheet_pull < SHEET_PULL_SEC:
        return
    if not _sheet_pull_guard.acquire(blocking=False):
        return
    _last_sheet_pull = time.time()

    def work() -> None:
        try:
            pull_sheet_database()
        except Exception:
            app.logger.exception("試算表讀取失敗")
        finally:
            _sheet_pull_guard.release()

    threading.Thread(target=work, name="sheet-pull", daemon=True).start()


def scheduler_loop() -> None:
    while True:
        time.sleep(5)
        try:
            maybe_decay()
        except Exception:
            app.logger.exception("等待時間更新失敗")
        try:
            maybe_pull_sheet()
        except Exception:
            app.logger.exception("試算表讀取失敗")


def start_scheduler() -> None:
    global _scheduler_started
    if _scheduler_started:
        return
    _scheduler_started = True
    threading.Thread(target=scheduler_loop, name="wait-decay", daemon=True).start()


REMOTE_BLOCKED = {"/api/admin/decay", "/api/admin/reset", "/api/database/download"}


@app.before_request
def block_remote_admin():
    if request.path in REMOTE_BLOCKED and request.headers.get("Cf-Connecting-Ip"):
        return jsonify({"error": "此功能只能在現場電腦使用"}), 403


@app.get("/api/health")
def health():
    return jsonify({"ok": True, "featureVersion": FEATURE_VERSION})


@app.get("/api/menu")
def menu():
    categories, items = current_catalog()
    with db_lock:
        conn = connect()
        try:
            sold = sold_counts(conn)
        finally:
            conn.close()
    return jsonify({"categories": categories, "items": with_remaining(items, sold)})


def items_text(items: list[dict]) -> str:
    return "、".join(f"{item['name']}×{item['qty']}" for item in items)


def post_sheet(payload: dict) -> dict:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    sheet_request = urllib.request.Request(
        SHEET_WEBAPP,
        data=data,
        headers={"Content-Type": "application/json", "User-Agent": "school-fair"},
        method="POST",
    )
    with _sheet_lock:
        with urllib.request.urlopen(sheet_request, timeout=30) as response:
            body = response.read().decode("utf-8", "replace")
    parsed = json.loads(body)
    if not isinstance(parsed, dict) or parsed.get("error"):
        raise RuntimeError(str(parsed))
    return parsed


def publish_sheet_async(payload: dict) -> None:
    if not SHEET_SYNC:
        return

    def work() -> None:
        try:
            post_sheet(payload)
        except Exception:
            app.logger.exception("試算表更新失敗")

    threading.Thread(target=work, name="sheet-sync", daemon=True).start()


@app.post("/api/orders")
def create_order():
    payload = request.get_json(silent=True) or {}
    try:
        items, total = normalize_items(payload)
        features = parse_features(payload)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    now = time.time()
    with db_lock:
        conn = connect()
        try:
            sold_out = over_limit(items, sold_counts(conn))
            if sold_out:
                return jsonify({"error": sold_out}), 409
            ahead = conn.execute(
                f"""
                SELECT COUNT(*) AS n FROM orders
                WHERE status IN ({",".join("?" * len(ACTIVE_QUEUE_STATUSES))})
                """,
                ACTIVE_QUEUE_STATUSES,
            ).fetchone()["n"]
            minutes = BASE_PREP_MINUTES + int(ahead) * MINUTES_PER_AHEAD
            number = next_number(conn)
            image_code = new_image_code(conn)
            cur = conn.execute(
                """
                INSERT INTO orders (
                    number, items_json, total, features_json, feature_version,
                    status, estimated_minutes, created_at, updated_at, image_code
                ) VALUES (?, ?, ?, ?, ?, 'preparing', ?, ?, ?, ?)
                """,
                (
                    number,
                    json.dumps(items, ensure_ascii=False),
                    total,
                    json.dumps(features) if features is not None else None,
                    FEATURE_VERSION if features is not None else None,
                    minutes,
                    now,
                    now,
                    image_code,
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (cur.lastrowid,)).fetchone()
            body = serialize_order(conn, row)
        finally:
            conn.close()
    publish_sheet_async(
        {
            "action": "order",
            "number": body["number"],
            "orderedAt": datetime.fromtimestamp(body["createdAt"], TAIPEI).strftime("%Y-%m-%d %H:%M:%S"),
            "imageCode": body["imageCode"],
            "items": items_text(body["items"]),
            "total": body["total"],
            "pickedUp": False,
        }
    )
    return jsonify(body), 201


@app.post("/api/orders/lookup")
def lookup_order():
    payload = request.get_json(silent=True) or {}
    try:
        features = parse_features(payload)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    if features is None:
        return jsonify({"error": "缺少人臉幾何特徵"}), 400

    with db_lock:
        conn = connect()
        try:
            rows = conn.execute(
                f"""
                SELECT * FROM orders
                WHERE features_json IS NOT NULL
                  AND status IN ({",".join("?" * len(LOOKUP_STATUSES))})
                ORDER BY id ASC
                """,
                LOOKUP_STATUSES,
            ).fetchall()
            scored: list[tuple[float, sqlite3.Row]] = []
            for row in rows:
                stored = json.loads(row["features_json"])
                if not isinstance(stored, list) or len(stored) != FEATURE_DIM:
                    continue
                scored.append((distance(features, [float(v) for v in stored]), row))
            scored.sort(key=lambda item: item[0])
            nearest = round(scored[0][0], 3) if scored else None
            app.logger.warning("掃臉比對 最近距離=%s 筆數=%d", nearest, len(scored))
            if not scored or scored[0][0] > LOOSE_THRESHOLD:
                return jsonify({"matched": False, "nearest": nearest})
            best_distance, best_row = scored[0]
            limit = MATCH_THRESHOLD if best_distance <= MATCH_THRESHOLD else LOOSE_THRESHOLD
            best_features = [float(value) for value in json.loads(best_row["features_json"])]
            matched_rows = []
            for dist, row in scored:
                stored = [float(value) for value in json.loads(row["features_json"])]
                same_face = dist <= limit or distance(stored, best_features) <= limit
                if same_face:
                    matched_rows.append(row)
            matched_rows.sort(key=lambda row: row["number"])
            orders = [serialize_order(conn, row) for row in matched_rows]
            return jsonify(
                {
                    "matched": True,
                    "loose": best_distance > MATCH_THRESHOLD,
                    "distance": round(best_distance, 5),
                    "order": serialize_order(conn, best_row),
                    "orders": orders,
                }
            )
        finally:
            conn.close()


@app.get("/api/orders/by-number/<number>")
def get_by_number(number: str):
    cleaned = number.strip().lstrip("#")
    if not cleaned.isdigit():
        return jsonify({"error": "號碼格式不正確"}), 400
    cleaned = f"{int(cleaned):03d}"
    with db_lock:
        conn = connect()
        try:
            row = conn.execute("SELECT * FROM orders WHERE number = ?", (cleaned,)).fetchone()
            if row is None:
                return jsonify({"error": "找不到這個號碼"}), 404
            return jsonify(serialize_order(conn, row))
        finally:
            conn.close()


@app.get("/api/database/download")
def download_database():
    if not DB_PATH.exists():
        return jsonify({"error": "還沒有資料庫"}), 404
    export_path = Path(tempfile.gettempdir()) / "school-fair-orders.db"
    with db_lock:
        source = sqlite3.connect(DB_PATH)
        target = sqlite3.connect(export_path)
        try:
            source.backup(target)
        finally:
            target.close()
            source.close()
    return send_file(
        export_path,
        as_attachment=True,
        download_name="orders.db",
        mimetype="application/octet-stream",
    )


@app.get("/api/orders")
def list_orders():
    with db_lock:
        conn = connect()
        try:
            rows = conn.execute("SELECT * FROM orders ORDER BY id DESC").fetchall()
            return jsonify({"orders": [serialize_order(conn, row) for row in rows]})
        finally:
            conn.close()


@app.delete("/api/orders/<int:order_id>")
def delete_order(order_id: int):
    """從即時明細移出這一筆。留存明細不刪。"""
    with db_lock:
        conn = connect()
        try:
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if row is None:
                return jsonify({"error": "找不到訂單"}), 404
            body = serialize_order(conn, row)
        finally:
            conn.close()
    if SHEET_SYNC:
        try:
            post_sheet({"action": "delete", "number": body["number"], "imageCode": body["imageCode"]})
        except Exception:
            app.logger.exception("刪除即時明細失敗")
            return jsonify({"error": "試算表上的即時明細還沒刪掉。請先部署新版後端，或直接在「即時明細」刪除該列。"}), 502
    with db_lock:
        conn = connect()
        try:
            conn.execute("DELETE FROM orders WHERE id = ?", (order_id,))
            conn.commit()
        finally:
            conn.close()
    return jsonify({"ok": True})


@app.post("/api/orders/<int:order_id>/pickup")
def pickup_order(order_id: int):
    """顧客付錢拿餐：留存明細標成已拿餐，即時明細和本機刪掉這一筆。"""
    with db_lock:
        conn = connect()
        try:
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if row is None:
                return jsonify({"error": "找不到訂單"}), 404
            if row["status"] == "done":
                return jsonify({"error": "這筆已經拿過餐了"}), 409
            if row["status"] != "ready":
                return jsonify({"error": f"#{row['number']} 還在製作中，做好後才能拿餐"}), 409
            body = serialize_order(conn, row)
        finally:
            conn.close()
    if SHEET_SYNC:
        target = {"number": body["number"], "imageCode": body["imageCode"]}
        try:
            post_sheet({"action": "pickup", **target})
            post_sheet({"action": "delete", **target})
        except Exception:
            app.logger.exception("拿餐寫入試算表失敗")
            return jsonify({"error": "試算表還沒更新，請再按一次，或請工作人員協助。"}), 502
    with db_lock:
        conn = connect()
        try:
            conn.execute("DELETE FROM orders WHERE id = ?", (order_id,))
            conn.commit()
        finally:
            conn.close()
    return jsonify({"ok": True, "number": body["number"]})


@app.patch("/api/orders/<int:order_id>/status")
def update_status(order_id: int):
    payload = request.get_json(silent=True) or {}
    status = payload.get("status")
    if status not in STATUS_LABELS:
        return jsonify({"error": "不支援的狀態"}), 400
    now = time.time()
    with db_lock:
        conn = connect()
        try:
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if row is None:
                return jsonify({"error": "找不到訂單"}), 404
            minutes = 0 if status in ("ready", "done") else row["estimated_minutes"]
            if status == "preparing" and minutes == 0:
                minutes = BASE_PREP_MINUTES
            conn.execute(
                """
                UPDATE orders
                SET status = ?, estimated_minutes = ?, updated_at = ?
                WHERE id = ?
                """,
                (status, minutes, now, order_id),
            )
            conn.commit()
            updated = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            body = serialize_order(conn, updated)
        finally:
            conn.close()
    if status == "done":
        publish_sheet_async(
            {
                "action": "pickup",
                "number": body["number"],
                "imageCode": body["imageCode"],
            }
        )
    return jsonify(body)


@app.post("/api/admin/decay")
def admin_decay():
    """測試用：立刻套用一次「過了一分鐘」的等待時間更新。"""
    affected = apply_decay(extra_steps=1)
    return jsonify({"ok": True, "affected": affected})


def clear_live_sheet() -> tuple[bool, str]:
    if not SHEET_SYNC:
        return True, ""
    try:
        post_sheet({"action": "delete", "all": True})
    except Exception:
        app.logger.exception("清除即時明細失敗")
        return False, "全部刪不掉，是因為試算表後端還沒有刪除功能。請先部署新版本。留存明細不會刪。"
    return True, ""


@app.post("/api/orders/clear-live")
def clear_live_orders():
    ok, message = clear_live_sheet()
    if not ok:
        return jsonify({"error": message}), 502
    with db_lock:
        conn = connect()
        try:
            conn.execute("DELETE FROM orders")
            conn.commit()
        finally:
            conn.close()
    return jsonify({"ok": True})


@app.post("/api/admin/reset")
def admin_reset():
    ok, message = clear_live_sheet()
    if not ok:
        return jsonify({"error": message}), 502
    with db_lock:
        conn = connect()
        try:
            conn.execute("DELETE FROM orders")
            conn.execute(
                "UPDATE meta SET value = ? WHERE key = 'last_decay'",
                (str(time.time()),),
            )
            conn.commit()
        finally:
            conn.close()
    return jsonify({"ok": True})


FRONTEND_DIST = (BASE_DIR.parent / "frontend" / "dist").resolve()


def send_frontend(path: str):
    if path == "api" or path.startswith("api/"):
        abort(404)
    candidate = (FRONTEND_DIST / path).resolve()
    if candidate != FRONTEND_DIST and FRONTEND_DIST not in candidate.parents:
        abort(404)
    if candidate.is_file():
        return send_file(candidate)
    index = FRONTEND_DIST / "index.html"
    if index.is_file():
        return send_file(index)
    abort(404)


@app.get("/")
def frontend_index():
    return send_frontend("index.html")


@app.get("/<path:path>")
def frontend_files(path: str):
    return send_frontend(path)


init_db()
start_scheduler()


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=False, threaded=True)
