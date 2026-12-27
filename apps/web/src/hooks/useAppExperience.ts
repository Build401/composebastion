import { useCallback, useEffect, useRef, useState } from "react";
import { uiPreferencesSchema, type AppPreference, type DockerApp, type UiPreferences } from "@composebastion/shared";
import { api, putJson } from "../api.js";

export function useAppExperience(userId: string) {
  const [preferences, setPreferences] = useState<AppPreference[]>([]);
  const [ui, setUi] = useState<UiPreferences>(() => uiPreferencesSchema.parse({}));
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSaveUi = useRef(false);
  const uiRef = useRef(ui);
  const generationRef = useRef(0);
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    const generation = ++generationRef.current;
    let active = true;
    setReady(false);
    setPreferences([]);
    const defaults = uiPreferencesSchema.parse({});
    uiRef.current = defaults;
    setUi(defaults);
    canSaveUi.current = false;
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.allSettled([
      api<{ preferences: AppPreference[] }>("/api/me/app-preferences", { signal }),
      api<{ preferences: UiPreferences }>("/api/me/ui-preferences", { signal }).then(({ preferences }) => uiPreferencesSchema.parse(preferences))
    ]).then(([apps, settings]) => {
      if (!active) return;
      if (apps.status === "fulfilled") setPreferences(apps.value.preferences);
      if (settings.status === "fulfilled") {
        uiRef.current = settings.value;
        setUi(settings.value);
        canSaveUi.current = true;
      }
      const failed = [apps, settings].find((result) => result.status === "rejected");
      setError(failed?.status === "rejected" ? String(failed.reason) : null);
      setReady(true);
    });
    return () => { active = false; controller.abort(); if (generation === generationRef.current) generationRef.current++; };
  }, [userId]);
  const updatePreference = useCallback(async (app: DockerApp, patch: { pinned?: boolean; opened?: true }) => {
    const generation = generationRef.current;
    try {
      const { preference } = await putJson<{ preference: AppPreference }>(`/api/me/app-preferences/${encodeURIComponent(app.id)}`, patch);
      if (generation !== generationRef.current) return;
      setPreferences((current) => [...current.filter((item) => item.hostId !== preference.hostId || item.accessKey !== preference.accessKey), preference]);
      setError(null);
    } catch (error) { if (generation === generationRef.current) setError(error instanceof Error ? error.message : String(error)); }
  }, []);
  const updateUi = useCallback((patch: Partial<UiPreferences>) => {
    const next = { ...uiRef.current, ...patch };
    if (JSON.stringify(next) === JSON.stringify(uiRef.current)) return;
    uiRef.current = next;
    setUi(next);
    if (!canSaveUi.current) return;
    const generation = generationRef.current;
    queue.current = queue.current.then(async () => {
      if (generation !== generationRef.current) return;
      try { await putJson("/api/me/ui-preferences", next); if (generation === generationRef.current) setError(null); }
      catch (error) { if (generation === generationRef.current) setError(error instanceof Error ? error.message : String(error)); }
    });
  }, []);
  return { preferences, ui, ready, error, updatePreference, updateUi };
}
