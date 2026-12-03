"""不需相機的 API 自我檢查。使用獨立資料庫檔。"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

TEMP_DB = Path(tempfile.gettempdir()) / "class-drive-thru-selftest.db"
if TEMP_DB.exists():
    TEMP_DB.unlink()
os.environ["ORDER_DB"] = str(TEMP_DB)
os.environ["SHEET_SYNC"] = "0"

from app import FEATURE_DIM, MENU, app, menu_from_sheet  # noqa: E402


def features(fill: float) -> list[float]:
    return [fill] * FEATURE_DIM


def main() -> None:
    client = app.test_client()
    menu = client.get("/api/menu")
    assert menu.status_code == 200
    assert [item["name"] for item in menu.json["categories"]] == ["食物", "即時明細", "留存明細"]
    assert len(menu.json["items"]) >= 1
    assert all(item["category"] == "food" for item in menu.json["items"])

    bad = client.post("/api/orders", json={"items": [{"id": "nope", "qty": 1}]})
    assert bad.status_code == 400

    created = client.post(
        "/api/orders",
        json={"items": [{"id": "chicken", "qty": 2}, {"id": "cola", "qty": 1}], "features": features(0.2)},
    )
    assert created.status_code == 201, created.json
    assert created.json["number"] == "001"
    assert created.json["total"] == 145
    assert created.json["estimatedMinutes"] == 2
    assert created.json["status"] == "preparing"

    found = client.post("/api/orders/lookup", json={"features": features(0.2)})
    assert found.json["matched"] is True
    assert found.json["order"]["number"] == "001"
    assert [item["number"] for item in found.json["orders"]] == ["001"]

    assert found.json["loose"] is False

    loose = client.post("/api/orders/lookup", json={"features": features(0.24)})
    assert loose.json["matched"] is True
    assert loose.json["loose"] is True
    assert [item["number"] for item in loose.json["orders"]] == ["001"]

    missed = client.post("/api/orders/lookup", json={"features": features(0.8)})
    assert missed.json["matched"] is False
    assert missed.json["nearest"] > 0.22

    second = client.post(
        "/api/orders",
        json={"items": [{"id": "ice", "qty": 1}], "features": features(0.201)},
    )
    assert second.status_code == 201
    same_face = client.post("/api/orders/lookup", json={"features": features(0.2)})
    assert same_face.json["matched"] is True
    assert [item["number"] for item in same_face.json["orders"]] == ["001", "002"]

    reset = client.post("/api/admin/reset")
    assert reset.status_code == 200
    solo = client.post(
        "/api/orders",
        json={"items": [{"id": "noodles", "qty": 1}], "features": features(0.55)},
    )
    assert solo.json["number"] == "001"
    assert solo.json["estimatedMinutes"] == 2
    assert client.post("/api/admin/decay").status_code == 200
    assert client.post("/api/admin/decay").status_code == 200
    ready = client.get("/api/orders/by-number/003")
    assert ready.status_code == 404
    ready = client.get("/api/orders/by-number/%231")
    assert ready.json["status"] == "ready"
    assert ready.json["estimatedMinutes"] == 0

    done = client.patch(f"/api/orders/{ready.json['id']}/status", json={"status": "done"})
    assert done.json["status"] == "done"
    hidden = client.post("/api/orders/lookup", json={"features": features(0.55)})
    assert hidden.json["matched"] is False

    paid = client.post(
        "/api/orders",
        json={"items": [{"id": "cola", "qty": 1}], "features": features(0.7)},
    )
    assert paid.status_code == 201
    early = client.post(f"/api/orders/{paid.json['id']}/pickup")
    assert early.status_code == 409
    assert client.get(f"/api/orders/by-number/{paid.json['number']}").status_code == 200
    client.patch(f"/api/orders/{paid.json['id']}/status", json={"status": "ready"})
    picked = client.post(f"/api/orders/{paid.json['id']}/pickup")
    assert picked.status_code == 200, picked.json
    assert picked.json["number"] == paid.json["number"]
    remaining = client.get("/api/orders").json["orders"]
    assert all(order["id"] != paid.json["id"] for order in remaining)
    assert client.get(f"/api/orders/by-number/{paid.json['number']}").status_code == 404
    assert client.post(f"/api/orders/{paid.json['id']}/pickup").status_code == 404

    ice = next(item for item in MENU if item["id"] == "ice")
    ice["limit"] = 2
    two = client.post("/api/orders", json={"items": [{"id": "ice", "qty": 2}], "features": features(0.9)})
    assert two.status_code == 201, two.json
    sold_out = client.post("/api/orders", json={"items": [{"id": "ice", "qty": 1}], "features": features(0.95)})
    assert sold_out.status_code == 409
    assert "已售完" in sold_out.json["error"]
    listed = {item["id"]: item for item in client.get("/api/menu").json["items"]}
    assert listed["ice"]["remaining"] == 0
    assert listed["cola"]["remaining"] is None
    del ice["limit"]

    ice["group"] = "第三組"
    grouped = client.get(f"/api/orders/by-number/{two.json['number']}").json
    assert grouped["items"][0]["group"] == "第三組"
    del ice["group"]

    parsed = menu_from_sheet({"items": [{"name": "冬瓜茶", "price": 50, "remark": " 冬瓜檸檬+5元 "}]})
    assert parsed[0]["remark"] == "冬瓜檸檬+5元"

    print("selftest ok")


if __name__ == "__main__":
    main()
