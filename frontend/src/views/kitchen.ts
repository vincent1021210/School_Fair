import { decayOneMinute, fetchOrders, resetOrders, updateStatus } from "../api";
import { button, el, go } from "../dom";
import type { Order } from "../types";

const NEXT: Record<Order["status"], Order["status"]> = {
  preparing: "pending",
  pending: "ready",
  ready: "done",
  done: "preparing",
};

const NEXT_LABEL: Record<Order["status"], string> = {
  preparing: "改為待取餐",
  pending: "改為可取餐",
  ready: "改為已取餐",
  done: "重設為製作中",
};

export function mountKitchen(root: HTMLElement): () => void {
  let timer = 0;
  const shell = el("main", "screen");
  const header = el("header", "topbar");
  header.append(button("返回首頁", "btn btn-small", () => go("/")), el("h1", "page-title", "廚房出餐測試"));
  const tools = el("div", "inline-actions");
  const notice = el("p", "fine-print", "這頁只供攤位人員測試。模擬一分鐘會讓製作中與待取餐的訂單減少 1 分鐘，到 0 分鐘時改為可取餐。");
  const list = el("div", "kitchen-list");
  tools.append(
    button("重新整理", "btn btn-small", () => void load()),
    button("模擬經過 1 分鐘", "btn btn-secondary", () => {
      decayOneMinute().then(() => load()).catch((error: Error) => {
        notice.textContent = error.message;
      });
    }),
    button("清空全部訂單", "btn btn-ghost", () => {
      if (!confirm("確定清除所有測試訂單？")) return;
      resetOrders().then(() => load()).catch((error: Error) => {
        notice.textContent = error.message;
      });
    }),
  );
  shell.append(header, tools, notice, list);
  root.append(shell);

  const load = () => {
    fetchOrders()
      .then(({ orders }) => {
        list.replaceChildren();
        if (orders.length === 0) {
          list.append(el("p", "message", "目前沒有訂單"));
          return;
        }
        orders.forEach((order) => list.append(renderOrder(order, load)));
      })
      .catch((error: Error) => {
        list.replaceChildren(el("p", "message error", error.message));
      });
  };

  load();
  timer = window.setInterval(load, 5000);
  return () => window.clearInterval(timer);
}

function renderOrder(order: Order, reload: () => void): HTMLElement {
  const card = el("article", "kitchen-card");
  const title = el("div", "kitchen-title");
  title.append(el("strong", "", `#${order.number}`), el("span", `badge status-${order.status}`, order.statusLabel));
  const lines = el("p", "kitchen-items", order.items.map((item) => `${item.name}×${item.qty}`).join("、"));
  const meta = el(
    "p",
    "fine-print",
    `$${order.total}　前方 ${order.ahead} 位　剩餘 ${order.estimatedMinutes} 分鐘　${order.hasFeatures ? "已建立幾何特徵" : "無線索，僅能用號碼查"}`,
  );
  const change = button(NEXT_LABEL[order.status], "btn btn-small", () => {
    updateStatus(order.id, NEXT[order.status]).then(reload).catch((error: Error) => {
      meta.textContent = error.message;
    });
  });
  card.append(title, lines, meta, change);
  return card;
}
