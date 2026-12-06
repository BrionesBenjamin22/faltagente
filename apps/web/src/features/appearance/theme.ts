"use client";
import { useSyncExternalStore } from "react";

export type ThemePreference = "light" | "dark" | "system";
const key = "falta-gente-theme-v1";
const legacyKey = "hyt-theme-v1";
const themeChangeEvent = "hyt-theme-change";
let memoryPreference: ThemePreference = "system";
let memoryOverride = false;

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function readPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  if (memoryOverride) return memoryPreference;
  try {
    const saved = window.localStorage.getItem(key);
    if (isThemePreference(saved)) {
      memoryPreference = saved;
      return saved;
    }
    const legacy = window.localStorage.getItem(legacyKey);
    if (isThemePreference(legacy)) {
      memoryPreference = legacy;
      return legacy;
    }
    memoryPreference = "system";
    return memoryPreference;
  } catch {
    return memoryPreference;
  }
}

function migrateLegacyPreference() {
  if (typeof window === "undefined") return;
  if (memoryOverride) return;
  try {
    const current = window.localStorage.getItem(key);
    const legacy = window.localStorage.getItem(legacyKey);
    if (isThemePreference(current)) {
      memoryPreference = current;
      memoryOverride = false;
      if (legacy !== null) {
        try { window.localStorage.removeItem(legacyKey); } catch { /* Keep the old value if cleanup is blocked. */ }
      }
      return;
    }
    if (!isThemePreference(legacy)) return;

    window.localStorage.setItem(key, legacy);
    if (window.localStorage.getItem(key) !== legacy) return;
    memoryPreference = legacy;
    memoryOverride = false;
    try { window.localStorage.removeItem(legacyKey); } catch { /* The new key remains authoritative. */ }
  } catch {
    // Keep the legacy preference available when storage cannot persist a migration.
  }
}

function apply(preference: ThemePreference) {
  const resolved = preference === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : preference;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
}

function subscribe(onChange: () => void) {
  migrateLegacyPreference();
  apply(readPreference());
  function update() {
    migrateLegacyPreference();
    apply(readPreference());
    onChange();
  }
  function updateFromStorage(event: StorageEvent) {
    if (event.key !== null && event.key !== key && event.key !== legacyKey) return;
    memoryOverride = false;
    update();
  }
  window.addEventListener("storage", updateFromStorage);
  window.addEventListener(themeChangeEvent, update);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", update);
  return () => {
    window.removeEventListener("storage", updateFromStorage);
    window.removeEventListener(themeChangeEvent, update);
    media.removeEventListener("change", update);
  };
}

export function useTheme() {
  const preference = useSyncExternalStore(subscribe, readPreference, () => "system" as const);
  function setPreference(value: ThemePreference) {
    memoryPreference = value;
    memoryOverride = true;
    try {
      window.localStorage.setItem(key, value);
      memoryOverride = false;
      try { window.localStorage.removeItem(legacyKey); } catch { /* Keep the new preference even if cleanup is blocked. */ }
    } catch {
      // Keep the in-memory preference usable when browser storage is blocked.
    }
    apply(value);
    window.dispatchEvent(new Event(themeChangeEvent));
  }
  return { preference, setPreference };
}
