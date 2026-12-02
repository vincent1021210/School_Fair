import { pickupOrder } from "../api";
import { el, goHome } from "../dom";
import type { Order } from "../types";

export function orderSummary(order: Order): string {
  const lines = order.items.map((item) => `${item.name}×${item.qty}`).join("、");
  return `#${order.number}｜${lines}｜$${order.total}｜${order.statusLabel}`;
}

export function payAndPickup(order: Order, shell: HTMLElement, message: HTMLElement): void {
  if (order.status !== "ready") {
    message.textContent = `#${order.number} 還在製作中，做好後才能拿餐`;
    return;
  }
  message.textContent = "正在完成拿餐…";
  pickupOrder(order.id)
    .then(() => {
      shell.querySelectorAll(".modal").forEach((node) => node.remove());
      const mask = el("div", "modal");
      const card = el("section", "modal-card success-card");
      card.append(el("p", "eyebrow", "付錢，拿餐"), el("h2", "ticket", `#${order.number}`), el("p", "", "已拿餐，謝謝光臨"));
      mask.append(card);
      shell.append(mask);
      sessionStorage.removeItem("currentNumber");
      window.setTimeout(() => goHome(), 2000);
    })
    .catch((error: Error) => {
      message.textContent = error.message;
    });
}
