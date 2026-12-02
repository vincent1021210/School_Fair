import { fetchByNumber } from "../api";
import { button, el, go, goHome } from "../dom";

export function mountManual(root: HTMLElement): () => void {
  const shell = el("main", "screen narrow");
  const header = el("header", "topbar");
  header.append(button("返回", "btn btn-small", () => goHome()), el("h1", "page-title", "手動輸入號碼"));
  const form = el("form", "manual-form");
  const input = document.createElement("input");
  input.className = "number-input";
  input.inputMode = "numeric";
  input.placeholder = "例如 001";
  input.maxLength = 6;
  input.autocomplete = "off";
  input.setAttribute("aria-label", "取餐號碼");
  const error = el("p", "message error hidden", "");
  const submit = button("查詢進度", "btn btn-primary", () => undefined);
  submit.type = "submit";
  form.append(el("p", "lead", "相機光線不足時，請輸入取餐號碼。"), input, error, submit);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const number = input.value.trim();
    if (!number) {
      error.textContent = "請輸入號碼";
      error.classList.remove("hidden");
      return;
    }
    submit.disabled = true;
    fetchByNumber(number)
      .then((order) => {
        sessionStorage.setItem("currentNumber", order.number);
        go(`/waiting/${order.number}`);
      })
      .catch((reason: Error) => {
        error.textContent = reason.message;
        error.classList.remove("hidden");
        submit.disabled = false;
      });
  });
  shell.append(header, form);
  root.append(shell);
  input.focus();
  return () => undefined;
}
