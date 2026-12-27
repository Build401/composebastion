import { api } from "../../api.js";
import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { DockerHost, ResourceSnapshot } from "@composebastion/shared";
import { type SearchResult } from "../../lib/globalSearch.js";
import { hostName } from "../../lib/hostScope.js";

export function GlobalSearch({
  hosts,
  resources,
  scopedHostIds,
  onPick
}: {
  hosts: DockerHost[];
  resources: ResourceSnapshot[];
  scopedHostIds: string[];
  onPick: (result: SearchResult) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [results, setResults] = useState<SearchResult[]>([]);
  const [pending, setPending] = useState(false);
  const [searchError, setSearchError] = useState("");
  const scopeKey = scopedHostIds.join(",");
  useEffect(() => {
    setResults([]); setSearchError(""); setPending(false);
    if (query.trim().length < 2 || !scopeKey) return;
    setPending(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(query.trim())}&hostIds=${encodeURIComponent(scopeKey)}`, { signal: controller.signal })
        .then((response) => { if (!controller.signal.aborted) { setResults(response.results); setPending(false); } })
        .catch((error) => { if (!controller.signal.aborted) { setSearchError(error instanceof Error ? error.message : String(error)); setPending(false); } });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, scopeKey]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  function pick(result: SearchResult) {
    onPick(result);
    setQuery("");
    setOpen(false);
  }

  return (
    <div className="globalSearch" ref={rootRef}>
      <Search size={16} aria-hidden />
      <input
        ref={inputRef}
        type="search"
        aria-label="Search apps, addresses, and hosts"
        placeholder="Search apps, addresses, and hosts (⌘K)"
        value={query}
        aria-expanded={open && results.length > 0}
        aria-controls="global-search-results"
        onChange={(event) => {
          setQuery(event.target.value);
          setResults([]);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && results.length) { event.preventDefault(); rootRef.current?.querySelector<HTMLButtonElement>("[role=option]")?.focus(); }
          if (event.key === "Enter" && results[0]) { event.preventDefault(); pick(results[0]); }
        }}
      />
      {open && query.trim().length >= 2 && !searchError && (pending || results.length === 0) && <div className="globalSearchResults" role="status">{pending ? "Searching…" : "No matching apps or resources in this scope."}</div>}
      {open && searchError && <div className="globalSearchResults notice error" role="alert">{searchError}</div>}
      {open && results.length > 0 && (
        <ul className="globalSearchResults" id="global-search-results" role="listbox">
          {results.map((result) => (
            <li key={`${result.kind}-${result.hostId}-${result.kind === "resource" ? result.resourceId : result.kind === "app" ? result.appId : "host"}`}>
              <button type="button" role="option" onKeyDown={(event) => {
                if (event.key === "Escape") { setOpen(false); inputRef.current?.focus(); }
                if (["ArrowDown", "ArrowUp"].includes(event.key)) {
                  event.preventDefault();
                  const options = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>("[role=option]") ?? []);
                  const index = options.indexOf(event.currentTarget);
                  const next = options[index + (event.key === "ArrowDown" ? 1 : -1)];
                  if (next) next.focus(); else inputRef.current?.focus();
                }
              }} onClick={() => pick(result)}>
                <strong>{result.label}</strong>
                <span>{result.kind === "host" ? result.detail : `${result.detail} · ${hostName(hosts, result.hostId)}`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
