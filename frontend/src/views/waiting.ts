import { fetchByNumber } from "../api";
import { button, el, go, goHome } from "../dom";
import type { Order } from "../types";
import { payAndPickup } from "./pickup";

const IDLE_SECONDS = 30;
const POLL_MS = 5000;

export function mountWaiting(root: HTMLElement, number: string): () => void {
  let idle = IDLE_SECONDS;
  let timer = 0;
  let poll = 0;
  let stopped = false;

  const shell = el("main", "screen");
  const header = el("header", "topbar");
  header.append(button("返回首頁", "btn btn-small", () => goHome()), el("h1", "page-title", "候餐進度"));
  const body = el("section", "wait-body");
  const idleNote = el("p", "idle-note", "");
  const stay = button("我還在看，重新計時", "btn btn-ghost", () => {
    idle = IDLE_SECONDS;
    renderIdle();
  });
  const pickupMessage = el("p", "message", "");
  shell.append(header, body, pickupMessage, idleNote, stay);
  root.append(shell);

  const renderIdle = () => {
    idleNote.textContent = `無人操作將在 ${idle} 秒後回到首頁，方便下一位客人`;
  };

  const renderOrder = (order: Order) => {
    body.replaceChildren();
    const ticket = el("p", "ticket", `#${order.number}`);
    const badge = el("p", `badge status-${order.status}`, order.statusLabel);
    const grid = el("div", "stat-grid");
    grid.append(stat("前方等待", `${order.ahead} 位`), stat("預估時間", order.status === "ready" || order.status === "done" ? "0 分鐘" : `${order.estimatedMinutes} 分鐘`));
    const list = el("ul", "order-lines");
    order.items.forEach((item) => {
      const row = el("li");
      row.append(el("span", "", item.name), el("strong", "", `×${item.qty}`));
      list.append(row);
    });
    body.append(
      ticket,
      badge,
      grid,
      el("h2", "section-label", "點餐明細"),
      list,
      el("p", "total-line", `合計 $${order.total}`),
      el("p", "fine-print", "預估時間由伺服器每 60 秒更新一次；廚房改變狀態時，這頁約每 5 秒同步。"),
    );
    if (order.status === "ready") {
      body.prepend(el("p", "ready-banner", "可以取餐了，請到拿餐櫃檯掃臉付錢"));
    }
    if (sessionStorage.getItem("home") !== "/pickup") return;
    if (order.status === "ready") {
      body.append(button("付錢，拿餐", "btn btn-primary", () => payAndPickup(order, shell, pickupMessage)));
    } else if (order.status !== "done") {
      body.append(el("p", "fine-print", "餐點做好後，這裡會出現「付錢，拿餐」"));
    }
  };

  const refresh = () => {
    fetchByNumber(number)
      .then((order) => {
        if (!stopped) renderOrder(order);
      })
      .catch((error: Error) => {
        if (stopped) return;
        body.replaceChildren(el("p", "message error", error.message), button("改用手動輸入", "btn btn-secondary", () => go("/manual")));
      });
  };

  const resetIdle = () => {
    idle = IDLE_SECONDS;
    renderIdle();
  };
  shell.addEventListener("pointerdown", resetIdle);

  renderIdle();
  refresh();
  poll = window.setInterval(refresh, POLL_MS);
  timer = window.setInterval(() => {
    idle -= 1;
    if (idle <= 0) {
      goHome();
      return;
    }
    renderIdle();
  }, 1000);

  return () => {
    stopped = true;
    window.clearInterval(poll);
    window.clearInterval(timer);
  };
}

function stat(label: string, value: string): HTMLElement {
  const card = el("article", "stat");
  card.append(el("span", "", label), el("strong", "", value));
  return card;
}
