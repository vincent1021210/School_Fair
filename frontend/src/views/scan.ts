import { createOrder, lookupByFeatures } from "../api";
import { button, el, go, goHome } from "../dom";
import { startCamera, stopCamera } from "../mediapipe/camera";
import { detectFace, disposeFaceLandmarker, getFaceLandmarker, meshConnections } from "../mediapipe/faceLandmarker";
import { averageFeatures, computeFeatures, isFacingCamera, isStable } from "../mediapipe/featureProcessor";
import { drawFaceOverlay } from "../mediapipe/overlay";
import type { Landmark } from "../types";
import { clearDraft, readDraft } from "./order";
import { orderSummary, payAndPickup } from "./pickup";

const SAMPLE_LIMIT = 8;
const TITLES = { register: "記錄取餐特徵", lookup: "掃臉查詢號碼", pickup: "付錢，拿餐" };
const SCANNING = {
  register: "請保持正視，正在記錄幾何比例",
  lookup: "請保持正視，正在尋找訂單",
  pickup: "請正視鏡頭，正在尋找要領的餐",
};

export function mountScan(root: HTMLElement, mode: "register" | "lookup" | "pickup"): () => void {
  let stream: MediaStream | null = null;
  let video: HTMLVideoElement | null = null;
  let frame = 0;
  let cancelled = false;
  let busy = false;
  let lastInfer = 0;
  let lastVideoTime = -1;
  const samples: number[][] = [];

  const shell = el("main", "screen scan-screen");
  const header = el("header", "topbar");
  header.append(
    button("返回", "btn btn-small", () => (mode === "register" ? go("/order") : goHome())),
    el("h1", "page-title", TITLES[mode]),
  );
  const stage = el("div", "stage");
  video = document.createElement("video");
  video.className = "camera";
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  const canvas = document.createElement("canvas");
  canvas.className = "overlay";
  stage.append(video, canvas);
  const hint = el("p", "hint", "正在啟動相機…");
  const progress = el("p", "progress", "");
  const actions = el("div", "inline-actions");
  shell.append(header, stage, hint, progress, actions);
  root.append(shell);

  const showFallback = (message: string) => {
    hint.textContent = message;
  };

  if (mode === "register") {
    actions.append(
      button("略過掃臉，只領號碼", "btn btn-secondary", () => {
        void submitRegister(null);
      }),
    );
  }
  actions.append(button("改用手動輸入號碼", "btn btn-ghost", () => go("/manual")));

  const dialog = (title: string, body: string, choices: HTMLButtonElement[]) => {
    const mask = el("div", "modal");
    const card = el("section", "modal-card");
    card.append(el("h2", "", title), el("p", "", body));
    const row = el("div", "modal-actions");
    choices.forEach((choice) => row.append(choice));
    card.append(row);
    mask.append(card);
    shell.append(mask);
    return card;
  };

  async function submitRegister(features: number[] | null) {
    if (busy) return;
    busy = true;
    hint.textContent = "正在建立訂單…";
    try {
      const order = await createOrder({ items: readDraft(), features });
      clearDraft();
      sessionStorage.setItem("currentNumber", order.number);
      const mask = el("div", "modal");
      const card = el("section", "modal-card success-card");
      card.append(
        el("p", "eyebrow", "點餐成功"),
        el("h2", "ticket", `#${order.number}`),
        el("p", "", `前方 ${order.ahead} 位，預估約 ${order.estimatedMinutes} 分鐘`),
      );
      mask.append(card);
      shell.append(mask);
      window.setTimeout(() => {
        if (!cancelled) go(`/waiting/${order.number}`);
      }, 1800);
    } catch (error) {
      busy = false;
      showFallback(error instanceof Error ? error.message : "建立訂單失敗");
    }
  }

  async function submitLookup(features: number[]) {
    if (busy) return;
    busy = true;
    hint.textContent = "正在比對訂單…";
    try {
      const result = await lookupByFeatures(features);
      const orders = result.orders?.length ? result.orders : result.order ? [result.order] : [];
      if (!result.matched || orders.length === 0) {
        const scanAgain = button("再掃一次", "btn btn-secondary", () => {
          shell.querySelectorAll(".modal").forEach((node) => node.remove());
          samples.length = 0;
          busy = false;
        });
        if (mode === "pickup") {
          dialog("找不到要領的餐", "請再掃一次，或改用號碼拿餐", [
            scanAgain,
            button("改用號碼拿餐", "btn btn-primary", () => go("/manual")),
            button("返回首頁", "btn btn-ghost", () => goHome()),
          ]);
          return;
        }
        dialog(result.ambiguous ? "無法確定是哪一筆" : "查無您的點餐紀錄", result.message || "請問是否要開始點餐？", [
          button("立即點餐", "btn btn-primary", () => go("/order")),
          scanAgain,
          button("返回首頁", "btn btn-ghost", () => goHome()),
        ]);
        return;
      }
      if (mode === "pickup") {
        const card = dialog(
          orders.length === 1 ? "已找到您的訂單！" : `找到您的 ${orders.length} 筆訂單`,
          result.loose ? "比對不是很確定，請確認號碼和餐點是你的，付錢後按下要領的那一筆" : "請付錢後按下要領的那一筆",
          [],
        );
        const message = el("p", "message", "");
        const row = card.querySelector(".modal-actions");
        orders.forEach((order) => {
          card.insertBefore(el("p", "", orderSummary(order)), row);
          const pick = button(
            order.status === "ready" ? `確認付錢並拿餐 #${order.number}` : `#${order.number} 製作中，還不能拿`,
            "btn btn-primary",
            () => payAndPickup(order, shell, message),
          );
          pick.disabled = order.status !== "ready";
          row?.append(pick);
        });
        row?.append(button("返回首頁", "btn btn-ghost", () => goHome()));
        card.append(message);
        return;
      }
      const openOrder = (number: string) => {
        sessionStorage.setItem("currentNumber", number);
        go(`/waiting/${number}`);
      };
      if (orders.length === 1) {
        const order = orders[0];
        dialog("已找到您的訂單！", `您是 #${order.number} 號，前方還需要等待 ${order.ahead} 位`, [
          button("查看餐點與倒數進度", "btn btn-primary", () => openOrder(order.number)),
          button("返回首頁", "btn btn-ghost", () => goHome()),
        ]);
        return;
      }
      dialog(
        "找到您的多筆訂單",
        `同一張臉有 ${orders.length} 筆未取餐：${orders.map((order) => `#${order.number}`).join("、")}`,
        [
          ...orders.map((order) => button(`查看 #${order.number}`, "btn btn-primary", () => openOrder(order.number))),
          button("返回首頁", "btn btn-ghost", () => goHome()),
        ],
      );
    } catch (error) {
      busy = false;
      showFallback(error instanceof Error ? error.message : "查詢失敗");
    }
  }

  function onFeatures(features: number[]) {
    samples.push(features);
    if (samples.length > SAMPLE_LIMIT) samples.shift();
    progress.textContent = `穩定度 ${samples.length}/${SAMPLE_LIMIT}`;
    if (!isStable(samples) || busy) return;
    const mean = averageFeatures(samples);
    samples.length = 0;
    if (mode === "register") void submitRegister(mean);
    else void submitLookup(mean);
  }

  function loop(detector: Awaited<ReturnType<typeof getFaceLandmarker>>, connections: { start: number; end: number }[]) {
    frame = requestAnimationFrame(() => loop(detector, connections));
    if (!video || cancelled || busy || document.hidden) return;
    if (video.currentTime === lastVideoTime) return;
    const now = performance.now();
    if (now - lastInfer < 50) return;
    lastVideoTime = video.currentTime;
    lastInfer = now;
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    const result = detectFace(detector, video);
    const landmarks = result?.faceLandmarks?.[0] as Landmark[] | undefined;
    const ctx = canvas.getContext("2d");
    if (!landmarks || !ctx) {
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      samples.length = 0;
      hint.textContent = "還沒看到完整的臉，請正視鏡頭";
      progress.textContent = "";
      return;
    }
    drawFaceOverlay(ctx, landmarks, connections);
    if (!isFacingCamera(landmarks)) {
      samples.length = 0;
      hint.textContent = "請再靠近一點，並把臉放正";
      progress.textContent = "";
      return;
    }
    const features = computeFeatures(landmarks);
    if (!features) {
      hint.textContent = "請保持不動，讓五官都在畫面裡";
      return;
    }
    hint.textContent = SCANNING[mode];
    onFeatures(features);
  }

  const draft = readDraft();
  if (mode === "register" && draft.length === 0) {
    hint.textContent = "還沒有選擇餐點";
    actions.append(button("回菜單", "btn btn-primary", () => go("/order")));
    return () => {
      cancelled = true;
    };
  }

  void (async () => {
    try {
      hint.textContent = "正在載入臉部模型…";
      const detector = await getFaceLandmarker();
      if (cancelled || !video) {
        disposeFaceLandmarker();
        return;
      }
      stream = await startCamera(video);
      if (cancelled) {
        stopCamera(stream, video);
        return;
      }
      hint.textContent = "請正視鏡頭，系統會在臉部穩定後自動繼續";
      loop(detector, meshConnections());
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      const detail = error instanceof Error ? error.message : "";
      const cameraFailed = ["NotAllowedError", "NotFoundError", "NotReadableError", "OverconstrainedError", "AbortError"].includes(name);
      showFallback(
        cameraFailed
          ? `無法使用相機（${detail || name}）。請允許相機權限，或改用下方按鈕。`
          : `臉部模型啟動失敗（${detail || "請改用手動號碼"}）。`,
      );
    }
  })();

  return () => {
    cancelled = true;
    if (frame) cancelAnimationFrame(frame);
    stopCamera(stream, video);
    disposeFaceLandmarker();
  };
}
