const SPREADSHEET_ID = "1dpzGutWsjvOU_yD2A0wen_Ht_acEPI1upcOnWhxBzQM";
const FOOD = "食物";
const LIVE = "及時名係";
const KEPT = "留存名係";
const LIMIT = "上限數量";
const GROUP = "小組";
const REMARK = "備註";
const ORDER_HEADER = ["號碼", "點餐時間", "圖片代碼", "餐點明細", "金額", "是否拿餐"];

function spreadsheet() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function sheet(name) {
  const found = spreadsheet().getSheetByName(name);
  if (!found) throw new Error("找不到分頁：" + name);
  return found;
}

function doGet(e) {
  const action = String((e && e.parameter && e.parameter.action) || "menu");
  if (action === "menu") return json(readMenu());
  if (action === "live") return json({ orders: readTable(LIVE) });
  if (action === "kept") return json({ orders: readTable(KEPT) });
  return json({ error: "不支援的查詢" });
}

function doPost(e) {
  const body = JSON.parse((e.postData && e.postData.contents) || "{}");
  if (body.action === "order") return json(addOrder(body));
  if (body.action === "pickup") return json(markPickup(body));
  if (body.action === "delete") return json(deleteOrders(body));
  if (body.action === "repair") return json(repairOrders());
  return json({ error: "不支援的動作" });
}

function readMenu() {
  const food = sheet(FOOD);
  ensureColumn(food, LIMIT);
  ensureColumn(food, GROUP);
  ensureColumn(food, REMARK);
  const values = food.getDataRange().getValues();
  if (values.length < 2) return { items: [] };
  const header = values[0].map(String);
  const nameAt = header.indexOf("品項");
  const priceAt = header.indexOf("價格");
  const noteAt = header.indexOf("餐點內容");
  const limitAt = header.indexOf(LIMIT);
  const groupAt = header.indexOf(GROUP);
  const remarkAt = header.indexOf(REMARK);
  const items = [];
  for (let i = 1; i < values.length; i++) {
    const name = String(values[i][nameAt] || "").trim();
    if (!name) continue;
    const limit = limitAt >= 0 ? String(values[i][limitAt]).trim() : "";
    items.push({
      name: name,
      price: Number(values[i][priceAt] || 0),
      note: noteAt >= 0 ? String(values[i][noteAt] || "") : "",
      limit: limit === "" ? null : Number(limit),
      group: groupAt >= 0 ? String(values[i][groupAt] || "").trim() : "",
      remark: remarkAt >= 0 ? String(values[i][remarkAt] || "").trim() : "",
    });
  }
  return { items: items };
}

function ensureColumn(target, title) {
  const width = Math.max(target.getLastColumn(), 1);
  const header = target.getRange(1, 1, 1, width).getValues()[0].map(String);
  if (header.indexOf(title) >= 0) return;
  target.getRange(1, width + 1).setValue(title);
}

function readTable(name) {
  const values = sheet(name).getDataRange().getValues();
  if (values.length < 2) return [];
  const header = values[0].map(String);
  return values.slice(1).filter(function (row) {
    return String(row[0] || "").trim();
  }).map(function (row) {
    const item = {};
    header.forEach(function (key, index) {
      item[key] = row[index];
    });
    return item;
  });
}

function orderNumber(value) {
  const digits = String(value || "").replace(/\D/g, "").replace(/^0+/, "");
  return digits ? digits.padStart(3, "0") : "";
}

function addOrder(body) {
  const row = [
    orderNumber(body.number),
    body.orderedAt || Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm:ss"),
    String(body.imageCode || ""),
    String(body.items || ""),
    Number(body.total || 0),
    body.pickedUp ? "是" : "否",
  ];
  appendOrder(LIVE, row);
  appendOrder(KEPT, row);
  return { ok: true };
}

function appendOrder(name, row) {
  const target = sheet(name);
  if (target.getLastRow() === 0) {
    target.getRange(1, 1, 1, ORDER_HEADER.length).setValues([ORDER_HEADER]);
  }
  const rowIndex = target.getLastRow() + 1;
  const range = target.getRange(rowIndex, 1, 1, row.length);
  range.setNumberFormats([["@", "@", "@", "@", "0", "@"]]);
  range.setValues([row]);
}

function repairOrders() {
  return {
    ok: true,
    live: repairSheet(LIVE),
    kept: repairSheet(KEPT),
  };
}

function repairSheet(name) {
  const target = sheet(name);
  const values = target.getDataRange().getValues();
  if (values.length < 2) return 0;
  const header = values[0].map(String);
  const numberAt = header.indexOf("號碼");
  const timeAt = header.indexOf("點餐時間");
  let count = 0;
  for (let i = 1; i < values.length; i++) {
    if (numberAt >= 0) {
      const text = orderNumber(values[i][numberAt]);
      if (text) target.getRange(i + 1, numberAt + 1).setNumberFormat("@").setValue(text);
    }
    if (timeAt >= 0 && values[i][timeAt] instanceof Date) {
      const text = Utilities.formatDate(values[i][timeAt], "Asia/Taipei", "yyyy-MM-dd HH:mm:ss");
      target.getRange(i + 1, timeAt + 1).setNumberFormat("@").setValue(text);
    }
    count++;
  }
  return count;
}

function deleteOrders(body) {
  return { ok: true, removed: removeLive(body) };
}

function removeLive(body) {
  const target = sheet(LIVE);
  const values = target.getDataRange().getValues();
  if (values.length < 2) return 0;
  const header = values[0].map(String);
  const codeAt = header.indexOf("圖片代碼");
  const numberAt = header.indexOf("號碼");
  const code = String(body.imageCode || "");
  const number = String(body.number || "").replace(/^0+/, "");
  const removeAll = body.all === true;
  let count = 0;
  for (let i = values.length - 1; i >= 1; i--) {
    const sameCode = code && codeAt >= 0 && String(values[i][codeAt]) === code;
    const sameNumber = number && numberAt >= 0 && String(values[i][numberAt]).replace(/^0+/, "") === number;
    if (removeAll || sameCode || sameNumber) {
      target.deleteRow(i + 1);
      count++;
    }
  }
  return count;
}

function markPickup(body) {
  const updated = updatePickup(LIVE, body) + updatePickup(KEPT, body);
  return { ok: true, updated: updated };
}

function updatePickup(name, body) {
  const target = sheet(name);
  const values = target.getDataRange().getValues();
  if (values.length < 2) return 0;
  const header = values[0].map(String);
  const codeAt = header.indexOf("圖片代碼");
  const numberAt = header.indexOf("號碼");
  const pickedAt = header.indexOf("是否拿餐");
  const code = String(body.imageCode || "");
  const number = String(body.number || "").replace(/^0+/, "");
  let count = 0;
  for (let i = 1; i < values.length; i++) {
    const sameCode = code && String(values[i][codeAt]) === code;
    const sameNumber = number && String(values[i][numberAt]).replace(/^0+/, "") === number;
    if (sameCode || sameNumber) {
      target.getRange(i + 1, pickedAt + 1).setValue("是");
      count++;
    }
  }
  return count;
}

function json(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
