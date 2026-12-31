import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJson, sendJson } from "./api.js";

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // Same limit as backend/src/supportFiles.js.
export const FILE_TYPES = ".pdf,.png,.jpg,.jpeg,.gif,.webp,.mp4,.webm,.mov";

export function sendText(base, body) {
  return sendJson(`${base}/messages`, "POST", { body });
}

export async function sendFile(base, file) {
  if (file.size > MAX_FILE_BYTES) throw new Error("Files can be up to 10 MB.");
  return fetchJson(`${base}/files`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
    body: file,
    timeout: 120000
  });
}

export function fileSize(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Calls onChange whenever the server says something changed, and after every reconnect, so
// nothing sent while the connection was down is missed. Only the visible tab stays connected:
// browsers allow six connections per site, and hidden tabs would use them all up.
export function useServerEvents(url, onChange, refreshOnClose = false, suspended = false) {
  const [interrupted, setInterrupted] = useState(false);
  const handler = useRef(onChange);
  handler.current = onChange;
  const [attempt, setAttempt] = useState(0);
  const [hidden, setHidden] = useState(document.visibilityState === "hidden");
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (!url) setInterrupted(false);
    if (url && suspended) { setInterrupted(true); return; }
    if (!url || hidden || typeof EventSource === "undefined") return;
    let timer;
    let active = true;
    const source = new EventSource(url);
    source.onmessage = () => {
      if (!active) return;
      // The server sends an initial event on each connection, including reconnects.
      setInterrupted(false);
      handler.current();
    };
    source.onerror = () => {
      if (!active) return;
      setInterrupted(true);
      // The browser reconnects by itself unless the server answered with an error.
      if (source.readyState === EventSource.CLOSED) {
        // EventSource hides the HTTP status. Recheck access and conversation state through the JSON API.
        if (refreshOnClose) handler.current();
        timer = setTimeout(() => setAttempt((n) => n + 1), 5000);
      }
    };
    return () => {
      active = false;
      clearTimeout(timer);
      source.close();
    };
  }, [url, hidden, attempt, refreshOnClose, suspended]);
  return interrupted;
}

// Holds the newest answer. A slow, older request can never put an old conversation back.
export function useLatest(initial) {
  const [value, setValue] = useState(initial);
  const newest = useRef(0);
  const run = useCallback(async (request) => {
    const turn = ++newest.current;
    const result = await request();
    if (turn === newest.current) setValue(result);
    return result;
  }, []);
  const reset = useCallback((next) => {
    newest.current += 1;
    setValue(next);
  }, []);
  return [value, run, reset];
}
