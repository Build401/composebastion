import { describe, expect, it } from "vitest";
import { navigationGroups } from "./navigation.js";
import { isTab, tabFromPath, tabPath } from "./tabRoute.js";

describe("apps-first navigation", () => {
  it("defaults to Home and preserves resource routes", () => {
    expect(tabFromPath("not-a-tab")).toBe("home");
    for (const tab of ["audit", "recovery", "containers", "host-metrics"] as const) {
      expect(isTab(tab)).toBe(true);
      expect(tabFromPath(tab)).toBe(tab);
      expect(tabPath(tab)).toBe(`/${tab}`);
    }
  });
  it("keeps old overview, Services, and Compose aliases", () => {
    expect(tabFromPath("overview")).toBe("home");
    expect(tabPath("overview")).toBe("/home");
    for (const alias of ["compose", "services"] as const) {
      expect(tabFromPath(alias)).toBe("apps");
      expect(tabPath(alias)).toBe("/apps");
    }
  });
  it("has five primary destinations and expandable infrastructure", () => {
    expect(navigationGroups.find((group) => group.title === "Main")?.items).toEqual(["home", "apps", "hosts", "recovery", "settings"]);
    expect(navigationGroups.find((group) => group.title === "Infrastructure")?.items).toEqual(["containers", "images", "networks", "volumes", "files", "ingress"]);
    expect(navigationGroups.find((group) => group.title === "Help")?.items).toEqual(["learn"]);
  });
});
