import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

const script = readFileSync(resolve(process.cwd(), "public/theme-init.js"), "utf8");
const currentKey = "falta-gente-theme-v1";
const legacyKey = "hyt-theme-v1";

function runBootstrap({
  saved = null,
  legacy = null,
  prefersDark = false,
  blockWrite = false,
  blockRead = false,
}: {
  saved?: string | null;
  legacy?: string | null;
  prefersDark?: boolean;
  blockWrite?: boolean;
  blockRead?: boolean;
} = {}) {
  const values = new Map<string, string>();
  if (saved !== null) values.set(currentKey, saved);
  if (legacy !== null) values.set(legacyKey, legacy);
  const localStorage = {
    getItem(key: string) {
      if (blockRead) throw new Error("Storage blocked");
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (blockWrite) throw new Error("Storage blocked");
      values.set(key, value);
    },
    removeItem(key: string) { values.delete(key); },
  };
  const html = { dataset: {} as Record<string, string>, style: { colorScheme: "" } };
  const listeners = new Map<string, () => void>();
  const window = {
    matchMedia: () => ({ matches: prefersDark, addEventListener: (_type: string, listener: () => void) => listeners.set("media", listener) }),
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
  };

  runInNewContext(script, { localStorage, window, document: { documentElement: html } });
  return { values, html, listeners };
}

it("migrates a legacy preference and applies it before the app mounts", () => {
  const { values, html } = runBootstrap({ legacy: "dark" });
  expect(values.get(currentKey)).toBe("dark");
  expect(values.has(legacyKey)).toBe(false);
  expect(html.dataset.theme).toBe("dark");
  expect(html.style.colorScheme).toBe("dark");
});

it("migrates an explicit system preference and follows the device theme", () => {
  const { values, html, listeners } = runBootstrap({ legacy: "system", prefersDark: true });
  expect(values.get(currentKey)).toBe("system");
  expect(values.has(legacyKey)).toBe(false);
  expect(html.dataset.theme).toBe("dark");
  expect(listeners.has("storage")).toBe(true);
  expect(listeners.has("media")).toBe(true);
});

it("keeps the old value and applies it when writing the new key fails", () => {
  const { values, html } = runBootstrap({ legacy: "dark", blockWrite: true });
  expect(values.has(currentKey)).toBe(false);
  expect(values.get(legacyKey)).toBe("dark");
  expect(html.dataset.theme).toBe("dark");
});

it("keeps a saved new preference authoritative and cleans up the legacy key", () => {
  const { values, html } = runBootstrap({ saved: "light", legacy: "dark" });
  expect(values.get(currentKey)).toBe("light");
  expect(values.has(legacyKey)).toBe(false);
  expect(html.dataset.theme).toBe("light");
});

it("defaults to the system theme when storage cannot be read", () => {
  const { values, html } = runBootstrap({ legacy: "dark", prefersDark: true, blockRead: true });
  expect(values.get(legacyKey)).toBe("dark");
  expect(values.has(currentKey)).toBe(false);
  expect(html.dataset.theme).toBe("dark");
});
