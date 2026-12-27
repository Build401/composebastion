import { useEffect, useState } from "react";

const STORAGE_KEY = "composebastion.selectedHostId";

export function useHostPreference(hostIds: string[], saved: string | null | undefined, bookmark: string | null, ready: boolean) {
  const [legacy] = useState(() => window.localStorage.getItem(STORAGE_KEY));
  const preferred = saved ?? legacy;
  const validBookmark = bookmark && hostIds.includes(bookmark) ? bookmark : null;
  const selectedHostId = validBookmark ?? (preferred && hostIds.includes(preferred) ? preferred : hostIds[0] ?? null);

  // A bookmark is temporary. Only mirror the resolved personal selection once
  // both sources have loaded, and never write a fallback to the server.
  useEffect(() => {
    if (!ready || validBookmark || !selectedHostId) return;
    if (window.localStorage.getItem(STORAGE_KEY) !== selectedHostId) {
      window.localStorage.setItem(STORAGE_KEY, selectedHostId);
    }
  }, [ready, selectedHostId, validBookmark]);
  return selectedHostId;
}
