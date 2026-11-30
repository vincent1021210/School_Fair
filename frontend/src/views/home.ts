import { button, el, go } from "../dom";

export function mountHome(root: HTMLElement): () => void {
  const shell = el("main", "screen home");
  const hero = el("section", "hero");
  const logo = document.createElement("img");
  logo.className = "logo";
  logo.alt = "班級得來速標誌";
  logo.src = `${import.meta.env.BASE_URL}logo-upright.png`;
  hero.append(
    logo,
    el("p", "eyebrow", "園遊會攤位"),
    el("h1", "title", "班級得來速"),
    el("p", "lead", "點餐後以臉部幾何比例幫你找回號碼。照片不會離開這台平板，光線不足時可以改用手輸號碼。"),
  );

  const actions = el("div", "action-stack");
  actions.append(
    button("開始點餐", "btn btn-primary", () => go("/order")),
    button("查詢號碼 / 取餐進度", "btn btn-secondary", () => go("/scan/lookup")),
    button("手動輸入號碼", "btn btn-ghost", () => go("/manual")),
  );

  const notes = el("ul", "note-list");
  ["請正視鏡頭，一次一位", "只儲存長寬深比例，不儲存照片", "閒置一段時間會回到這頁，方便下一位"].forEach((text) => {
    notes.append(el("li", "", text));
  });

  const footer = el("footer", "staff-row");
  footer.append(button("工作人員：出餐狀態", "text-link", () => go("/kitchen")));
  const fullscreen = button("全螢幕顯示", "text-link", () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => undefined);
    } else {
      document.exitFullscreen().catch(() => undefined);
    }
  });
  footer.append(fullscreen);

  shell.append(hero, actions, notes, footer);
  root.append(shell);
  return () => undefined;
}
