import { clearLiveOrders, fetchOrders, removeLiveOrder, updateStatus } from "../api";
import { button, el, setHome } from "../dom";
import type { Order } from "../types";

export function mountKitchen(root: HTMLElement): () => void {
  let timer = 0;
  const shell = el("main", "screen");
  const header = el("header", "topbar");
  setHome("/staff");
  header.append(el("h1", "page-title", "工作人員：即時明細"));
  const tools = el("div", "inline-actions");
  const notice = el("p", "fine-print", "這頁跟試算表「即時明細」相同。單獨刪除和全部刪除都只清即時明細，留存明細會保留。");
  const list = el("div", "kitchen-list");
  tools.append(
    button("重新整理", "btn btn-small", () => void load()),
    button("全部刪除", "btn btn-ghost", () => {
      if (!confirm("確定刪除全部即時明細？留存明細會保留。")) return;
      clearLiveOrders().then(load).catch((error: Error) => {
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
        const live = [...orders].sort((left, right) => left.number.localeCompare(right.number));
        if (live.length === 0) {
          list.append(el("p", "message", "目前沒有即時明細"));
          return;
        }
        live.forEach((order) => list.append(renderOrder(order, load, notice)));
      })
      .catch((error: Error) => {
        list.replaceChildren(el("p", "message error", error.message));
      });
  };

  load();
  timer = window.setInterval(load, 5000);
  return () => window.clearInterval(timer);
}

function orderedAt(order: Order): string {
  return new Date(order.createdAt * 1000).toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function renderOrder(order: Order, reload: () => void, notice: HTMLElement): HTMLElement {
  const cooking = order.status === "preparing" || order.status === "pending";
  const card = el("article", "kitchen-card");
  const title = el("div", "kitchen-title");
  title.append(
    el("strong", "", `#${order.number}`),
    el("span", `badge status-${order.status}`, order.status === "done" ? "已拿餐" : cooking ? "製作中" : "待取餐"),
  );
  const lines = el(
    "p",
    "kitchen-items",
    order.items.map((item) => `${item.name}×${item.qty}${item.group ? `（${item.group}）` : ""}`).join("、"),
  );
  const meta = el(
    "p",
    "fine-print",
    `點餐時間 ${orderedAt(order)}　圖片代碼 ${order.imageCode || "無"}　金額 $${order.total}`,
  );
  const actions = el("div", "inline-actions");
  if (cooking) {
    actions.append(
      button("製作完成待取餐", "btn btn-small", () => {
        updateStatus(order.id, "ready").then(reload).catch((error: Error) => {
          notice.textContent = error.message;
        });
      }),
    );
  }
  actions.append(
    button("單獨刪除", "btn btn-ghost", () => {
      if (!confirm(`確定單獨刪除 #${order.number}？留存明細會保留。`)) return;
      removeLiveOrder(order.id).then(reload).catch((error: Error) => {
        notice.textContent = error.message;
      });
    }),
  );
  card.append(title, lines, meta, actions);
  return card;
}
