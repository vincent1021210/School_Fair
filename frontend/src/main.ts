import { renderRoute, type Destroy } from "./router";
import "./style.css";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("找不到應用程式根節點");

let destroy: Destroy = () => undefined;

function paint(): void {
  destroy();
  root!.replaceChildren();
  destroy = renderRoute(root!);
}

window.addEventListener("hashchange", paint);
paint();
