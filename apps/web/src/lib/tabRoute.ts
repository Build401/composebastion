import { hostlessTabs, tabs, type Tab } from "./navigation.js";

const tabIds = new Set<Tab>(tabs.map((item) => item.id));

export function isTab(value: string | undefined): value is Tab {
  return Boolean(value && tabIds.has(value as Tab));
}

export function tabFromPath(segment: string | undefined, fallback: Tab = "home"): Tab {
  if (segment === "overview") return "home";
  if (segment === "compose" || segment === "services") return "apps";
  return isTab(segment) ? segment : fallback;
}

export function tabPath(tab: Tab) {
  if (tab === "overview") return "/home";
  if (tab === "compose" || tab === "services") return "/apps";
  return `/${tab}`;
}

export function tabRequiresHost(tab: Tab) {
  return !hostlessTabs.has(tab);
}
