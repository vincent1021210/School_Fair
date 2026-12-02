import { button, el, go, setHome } from "../dom";
import { fullscreenButton } from "./home";

export function mountPickupHome(root: HTMLElement): () => void {
  setHome("/pickup");
  const shell = el("main", "screen home");
  const hero = el("section", "hero");
  const logo = document.createElement("img");
  logo.className = "logo";
  logo.alt = "班級得來速標誌";
  logo.src = `${import.meta.env.BASE_URL}logo-upright.png`;
  hero.append(
    logo,
    el("p", "eyebrow", "取餐櫃檯"),
    el("h1", "title", "付錢，拿餐"),
    el("p", "lead", "餐點做好後，請掃臉找到你的訂單，付錢後就能拿餐。"),
  );

  const actions = el("div", "action-stack");
  actions.append(
    button("掃臉拿餐", "btn btn-primary", () => go("/scan/pickup")),
    button("用號碼拿餐", "btn btn-ghost", () => go("/manual")),
  );

  const footer = el("footer", "staff-row");
  footer.append(fullscreenButton());

  shell.append(hero, actions, footer);
  root.append(shell);
  return () => undefined;
}
