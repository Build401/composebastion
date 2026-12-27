import { describe, expect, it } from "vitest";
import type { AppPreference, DockerApp, DockerHost, OperationJob } from "@composebastion/shared";
import { getScopedHostIds } from "./hostScope.js";
import { homeApps, unresolvedJobs } from "./appExperience.js";

describe("personal Home contents", () => {
  it("pins before recent apps, limits recents, and never crosses hosts by name", () => {
    const apps = Array.from({ length: 9 }, (_, i) => ({ id: `${i}`, name: `App ${i}`, hostId: i === 0 ? "first" : "second", accessKey: `container:${i}` } as DockerApp));
    const preferences = apps.map((app, i) => ({ hostId: app.hostId, accessKey: app.accessKey!, pinned: i === 0, lastOpenedAt: `2026-10-09T00:0${i}:00Z` } as AppPreference));
    const result = homeApps(apps, preferences);
    expect(result.pinned.map((app) => app.id)).toEqual(["0"]);
    expect(result.recent.map((app) => app.id)).toEqual(["8", "7", "6", "5", "4", "3"]);
    expect(result.fallback).toEqual([]);
  });
  it("keeps custom scopes explicit, including an empty selection", () => {
    const hosts = [{ id: "one" }, { id: "two" }] as DockerHost[];
    expect(getScopedHostIds(hosts, "one", "custom", [])).toEqual([]);
    expect(getScopedHostIds(hosts, "one", "custom", ["two", "unknown"])).toEqual(["two"]);
    expect(getScopedHostIds(hosts, "one", "all", [])).toEqual(["one", "two"]);
  });
  it("clears ordinary failures after success but retains ambiguous remote outcomes", () => {
    const make = (id: string, status: OperationJob["status"], createdAt: string, error: string | null) => ({ id, status, createdAt, error, hostId: "host", type: "container.restart", payload: { containerId: "app" }, updatedAt: createdAt, completedAt: createdAt, result: null, createdBy: null, attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, startedAt: null, progress: [], correlationId: id } as OperationJob);
    expect(unresolvedJobs([make("failed", "failed", "1", "failed"), make("success", "completed", "2", null)])).toEqual([]);
    expect(unresolvedJobs([make("ambiguous", "failed", "1", "REMOTE_OUTCOME_UNKNOWN: inspect server"), make("success", "completed", "2", null)]).map((job) => job.id)).toEqual(["ambiguous"]);
  });
});
