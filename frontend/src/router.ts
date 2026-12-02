import { mountHome } from "./views/home";
import { mountKitchen } from "./views/kitchen";
import { mountManual } from "./views/manual";
import { mountOrder } from "./views/order";
import { mountPickupHome } from "./views/pickupHome";
import { mountScan } from "./views/scan";
import { mountWaiting } from "./views/waiting";

export type Destroy = () => void;

export function renderRoute(root: HTMLElement): Destroy {
  const path = (location.hash.replace(/^#/, "") || "/").split("?")[0];
  if (path === "/order") return mountOrder(root);
  if (path === "/scan/register") return mountScan(root, "register");
  if (path === "/scan/lookup") return mountScan(root, "lookup");
  if (path === "/scan/pickup") return mountScan(root, "pickup");
  if (path === "/manual") return mountManual(root);
  if (path === "/pickup") return mountPickupHome(root);
  if (path === "/staff" || path === "/kitchen") return mountKitchen(root);
  if (path.startsWith("/waiting/")) return mountWaiting(root, decodeURIComponent(path.slice("/waiting/".length)));
  return mountHome(root);
}
