export type MenuCategory = {
  id: string;
  name: string;
};

export type MenuItem = {
  id: string;
  name: string;
  price: number;
  tag: string;
  category: string;
  points?: string[];
  limit?: number | null;
  remark?: string;
  remaining?: number | null;
};

export type OrderLine = {
  id: string;
  name: string;
  price: number;
  qty: number;
  lineTotal: number;
  group?: string;
};

export type Order = {
  id: number;
  number: string;
  imageCode?: string;
  items: OrderLine[];
  total: number;
  status: "preparing" | "pending" | "ready" | "done";
  statusLabel: string;
  estimatedMinutes: number;
  ahead: number;
  hasFeatures: boolean;
  createdAt: number;
  updatedAt: number;
};

export type DraftLine = {
  id: string;
  qty: number;
};

export type Landmark = {
  x: number;
  y: number;
  z: number;
};
