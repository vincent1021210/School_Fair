# 班級得來速

園遊會用的點餐與候餐查詢。臉部特徵在平板瀏覽器裡用 MediaPipe Face Landmarker 計算，只把長、寬、深度比例送到後端；不上傳照片或影片。

這不是門禁等級的人臉辨識。比例接近時可能對到別人，或因側臉、逆光而失敗，所以一律保留手動號碼。

## 目錄

- `backend/`：Flask、SQLite、訂單與每分鐘等待時間更新
- `frontend/`：Vite + TypeScript、四個顧客流程與廚房測試頁
- `docs/平板單一App鎖定評估報告.md`：平板無法靠一般 App 自己鎖死系統的說明與方案比較

## 啟動

需要 Python 3.12 與 Node.js 20 以上。

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python app.py
```

另開一個終端機：

```powershell
cd frontend
npm install
npm run dev
```

瀏覽器打開終端機顯示的本機網址（預設 `http://localhost:5173`）。同一區網的平板可用電腦的區網 IP 加上埠號 5173。相機需要 `localhost` 或 HTTPS。

第一次執行前端前，請確認這兩個資源已在本機：

- `frontend/public/models/face_landmarker.task`
- `frontend/public/wasm/`（由 `@mediapipe/tasks-vision` 的 wasm 檔複製而來）

## 畫面

1. 首頁：開始點餐、查詢號碼、手動輸入號碼
2. 點餐：選數量後確認，接著掃臉建立幾何比例；沒有相機時可只領號碼
3. 查詢：只比對尚未取走的訂單；找不到時可改去點餐或回首頁
4. 候餐：顯示號碼、明細、前方人數與剩餘分鐘；約每 5 秒讀取後端，閒置 30 秒回首頁
5. 工作人員頁 `#/kitchen`：切換製作中、待取餐、可取餐、已取餐，並可模擬過了一分鐘

後端每 60 秒把「製作中／待取餐」的剩餘分鐘減 1，減到 0 就改為可取餐。新訂單的初始分鐘為 2 分鐘，再加上前方每筆未完成訂單 2 分鐘。

廚房頁與 `/api/admin/*` 沒有登入保護，只適合攤位區網，不要暴露到公開網際網路。活動結束後刪除 `backend/data/orders.db` 即可清掉訂單與幾何比例。
