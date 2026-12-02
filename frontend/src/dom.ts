export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

export function go(hash: string): void {
  location.hash = hash;
}

/** 每個入口連結（點餐、拿餐、工作人員）各自的首頁。 */
export function setHome(hash: string): void {
  sessionStorage.setItem("home", hash);
}

export function goHome(): void {
  go(sessionStorage.getItem("home") || "/");
}
