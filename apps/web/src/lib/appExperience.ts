import type { AppPreference, DockerApp, OperationJob } from "@composebastion/shared";

export function preferenceFor(app: DockerApp, preferences: AppPreference[]) {
  return preferences.find((item) => item.hostId === app.hostId && item.accessKey === app.accessKey);
}
export function homeApps(apps: DockerApp[], preferences: AppPreference[]) {
  const pinned = apps.filter((app) => preferenceFor(app, preferences)?.pinned).sort((a, b) => a.name.localeCompare(b.name));
  const recent = apps.filter((app) => !preferenceFor(app, preferences)?.pinned && preferenceFor(app, preferences)?.lastOpenedAt)
    .sort((a, b) => (preferenceFor(b, preferences)?.lastOpenedAt ?? "").localeCompare(preferenceFor(a, preferences)?.lastOpenedAt ?? "")).slice(0, 6);
  return { pinned, recent, fallback: pinned.length || recent.length ? [] : [...apps].sort((a, b) => a.name.localeCompare(b.name)) };
}
export function unresolvedJobs(jobs: OperationJob[]) {
  const latest = new Map<string, OperationJob>();
  for (const job of [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const payload = job.payload ?? {};
    const target = payload.containerId ?? payload.stackId ?? payload.appId ?? payload.recoveryPointId ?? payload.sourceId ?? payload.volumeName ?? payload.analysisId ?? "host";
    const key = `${job.hostId}|${job.type.split(".")[0]}|${String(target)}`;
    if (["completed", "failed"].includes(job.status) && !latest.has(key)) latest.set(key, job);
  }
  const ambiguous = jobs.filter((job) => job.status === "failed" && /WORKER_LOST|REMOTE_OUTCOME_UNKNOWN/.test(job.error ?? ""));
  return [...new Map([...latest.values()].filter((job) => job.status === "failed").concat(ambiguous).map((job) => [job.id, job])).values()];
}
