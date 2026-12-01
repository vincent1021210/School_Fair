import { setApiBase } from "./api";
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

async function loadRemoteApi(): Promise<void> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}server.json?t=${Date.now()}`, {
      cache: "no-store",
    });
    if (!response.ok) return;
    const data = (await response.json()) as { apiBase?: string };
    const apiBase = data.apiBase?.trim();
    if (apiBase) setApiBase(apiBase);
  } catch {
    // 現場電腦直接開網頁時沒有 server.json，繼續使用相對路徑。
  }
}

window.addEventListener("hashchange", paint);
loadRemoteApi().finally(paint);
