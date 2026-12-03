import { fetchMenu } from "../api";
import { button, el, go, goHome } from "../dom";
import type { DraftLine, MenuCategory, MenuItem } from "../types";

const DRAFT_KEY = "draftOrder";

export function readDraft(): DraftLine[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "[]") as DraftLine[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((line) => line && typeof line.id === "string" && Number.isInteger(line.qty) && line.qty > 0);
  } catch {
    return [];
  }
}

export function writeDraft(lines: DraftLine[]): void {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify(lines));
}

export function clearDraft(): void {
  sessionStorage.removeItem(DRAFT_KEY);
}

export function mountOrder(root: HTMLElement): () => void {
  const shell = el("main", "screen");
  const header = el("header", "topbar");
  header.append(
    button("返回", "btn btn-small", () => goHome()),
    el("h1", "page-title", "選擇餐點"),
  );
  const tabs = el("div", "category-tabs");
  const list = el("div", "menu-list");
  const total = el("div", "cart-bar");
  shell.append(header, tabs, list, total);
  root.append(shell);

  const qty = new Map<string, number>();
  readDraft().forEach((line) => qty.set(line.id, line.qty));
  let categories: MenuCategory[] = [];
  let menu: MenuItem[] = [];
  let activeCategory = "food";

  const persist = () => {
    writeDraft(
      [...qty.entries()]
        .filter(([, count]) => count > 0)
        .map(([id, count]) => ({ id, qty: count })),
    );
  };

  const render = () => {
    tabs.replaceChildren();
    categories.forEach((category) => {
      const tab = button(category.name, activeCategory === category.id ? "category-tab is-active" : "category-tab", () => {
        activeCategory = category.id;
        render();
      });
      tabs.append(tab);
    });

    list.replaceChildren();
    const visible = menu.filter((item) => item.category === activeCategory);
    if (visible.length === 0) {
      list.append(el("p", "message", "品項尚未匯入"));
    }
    visible.forEach((item) => {
      const most = item.remaining == null ? 20 : Math.min(20, item.remaining);
      if ((qty.get(item.id) ?? 0) > most) {
        qty.set(item.id, most);
        persist();
      }
      const count = qty.get(item.id) ?? 0;
      const card = el("article", "menu-card");
      const info = el("div", "menu-info");
      const name = el("h2", "item-name", item.name);
      if (item.tag) name.append(el("span", "tag", item.tag));
      info.append(name, el("p", "price", `$${item.price}`));
      if (item.remark) info.append(el("p", "item-remark", `備註：${item.remark}`));
      if (item.remaining != null) {
        info.append(el("p", "fine-print", item.remaining === 0 ? "已售完" : `剩 ${item.remaining} 份`));
      }
      if (item.points?.length) info.append(el("p", "fine-print", item.points.join(" · ")));
      const controls = el("div", "qty");
      const minus = button("－", "qty-btn", () => {
        qty.set(item.id, Math.max(0, (qty.get(item.id) ?? 0) - 1));
        persist();
        render();
      });
      minus.disabled = count === 0;
      minus.setAttribute("aria-label", `減少${item.name}`);
      const plus = button("＋", "qty-btn", () => {
        qty.set(item.id, Math.min(most, (qty.get(item.id) ?? 0) + 1));
        persist();
        render();
      });
      plus.disabled = count >= most;
      plus.setAttribute("aria-label", `增加${item.name}`);
      controls.append(minus, el("span", "qty-num", String(count)), plus);
      card.append(info, controls);
      list.append(card);
    });

    const amount = menu.reduce((sum, item) => sum + item.price * (qty.get(item.id) ?? 0), 0);
    const chosen = [...qty.values()].reduce((sum, count) => sum + count, 0);
    total.replaceChildren();
    const summary = el("div", "cart-summary");
    summary.append(el("strong", "", `合計 $${amount}`), el("span", "", `共 ${chosen} 份`));
    const confirm = button("確認點餐", "btn btn-primary", () => go("/scan/register"));
    confirm.disabled = chosen === 0;
    total.append(summary, confirm);
  };

  const loadMenu = () => {
    fetchMenu()
      .then((data) => {
        menu = data.items;
        categories = data.categories.filter((category) => menu.some((item) => item.category === category.id));
        if (!categories.some((category) => category.id === activeCategory) && categories[0]) {
          activeCategory = categories[0].id;
        }
        render();
      })
      .catch((error: Error) => {
        if (!menu.length) list.append(el("p", "message error", error.message));
      });
  };

  loadMenu();
  const menuTimer = window.setInterval(loadMenu, 15_000);
  return () => window.clearInterval(menuTimer);
}
