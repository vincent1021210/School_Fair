import type { DraftLine, MenuCategory, MenuItem, Order } from "./types";

export const FEATURE_VERSION = 1;
export const CLOUD_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1dpzGutWsjvOU_yD2A0wen_Ht_acEPI1upcOnWhxBzQM/edit?gid=820691603";

const API_BASE_KEY = "apiBase";

export function getApiBase(): string {
  return localStorage.getItem(API_BASE_KEY) || import.meta.env.VITE_API_BASE || "";
}

export function setApiBase(value: string): void {
  const cleaned = value.trim().replace(/\/$/, "");
  if (cleaned) localStorage.setItem(API_BASE_KEY, cleaned);
  else localStorage.removeItem(API_BASE_KEY);
}

function apiUrl(path: string): string {
  return `${getApiBase()}${path}`;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(url), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || "連線失敗，請稍後再試");
  }
  return data;
}

export async function downloadDatabase(): Promise<void> {
  const response = await fetch(apiUrl("/api/database/download"));
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "無法下載資料庫，請改用雲端試算表");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "orders.db";
  link.click();
  URL.revokeObjectURL(url);
}

export function fetchMenu(): Promise<{ categories: MenuCategory[]; items: MenuItem[] }> {
  return request("/api/menu");
}

export function createOrder(input: {
  items: DraftLine[];
  features: number[] | null;
}): Promise<Order> {
  return request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      items: input.items,
      features: input.features,
      featureVersion: input.features ? FEATURE_VERSION : undefined,
    }),
  });
}

export function lookupByFeatures(features: number[]): Promise<{
  matched: boolean;
  loose?: boolean;
  nearest?: number | null;
  ambiguous?: boolean;
  message?: string;
  distance?: number;
  order?: Order;
  orders?: Order[];
}> {
  return request("/api/orders/lookup", {
    method: "POST",
    body: JSON.stringify({ features, featureVersion: FEATURE_VERSION }),
  });
}

export function fetchByNumber(number: string): Promise<Order> {
  return request(`/api/orders/by-number/${encodeURIComponent(number)}`);
}

export function fetchOrders(): Promise<{ orders: Order[] }> {
  return request("/api/orders");
}

export function removeLiveOrder(id: number): Promise<{ ok: boolean }> {
  return request(`/api/orders/${id}`, { method: "DELETE" });
}

export function pickupOrder(id: number): Promise<{ ok: boolean; number: string }> {
  return request(`/api/orders/${id}/pickup`, { method: "POST", body: "{}" });
}

export function clearLiveOrders(): Promise<{ ok: boolean }> {
  return request("/api/orders/clear-live", { method: "POST", body: "{}" });
}

export function updateStatus(id: number, status: Order["status"]): Promise<Order> {
  return request(`/api/orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export function decayOneMinute(): Promise<{ ok: boolean; affected: number }> {
  return request("/api/admin/decay", { method: "POST", body: "{}" });
}

export function resetOrders(): Promise<{ ok: boolean }> {
  return request("/api/admin/reset", { method: "POST", body: "{}" });
}
