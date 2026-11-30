import type { DraftLine, MenuCategory, MenuItem, Order } from "./types";

export const FEATURE_VERSION = 1;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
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
  ambiguous?: boolean;
  message?: string;
  distance?: number;
  order?: Order;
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
