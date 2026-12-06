import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Appearance } from "./appearance";
import { ThemeMenu } from "./theme-menu";

const storageKey = "falta-gente-theme-v1";
const legacyStorageKey = "hyt-theme-v1";
const themes = [
  { value: "light", label: "Claro", icon: "lucide-sun" },
  { value: "dark", label: "Oscuro", icon: "lucide-moon" },
  { value: "system", label: "Sistema", icon: "lucide-monitor" },
] as const;

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = "";
});
afterEach(() => vi.restoreAllMocks());

function openMenu() {
  const trigger = screen.getByRole("button", { name: /Cambiar tema/ });
  fireEvent.keyDown(trigger, { key: "Enter" });
  return trigger;
}

it("opens the explicit three-option menu with a primary pointer press", () => {
  render(<ThemeMenu />);
  const trigger = screen.getByRole("button", { name: /Cambiar tema/ });
  fireEvent(trigger, new MouseEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: false }));
  expect(screen.getByRole("menu")).toBeInTheDocument();
  expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
  expect(localStorage.getItem(storageKey)).toBeNull();
});

it.each(themes)("represents the persisted $value preference with its icon and checked menu option", ({ value, label, icon }) => {
  localStorage.setItem(storageKey, value);
  render(<ThemeMenu />);
  const trigger = screen.getByRole("button", { name: `Cambiar tema: ${label}` });
  expect(trigger.querySelector("svg")).toHaveClass(icon);
  expect(trigger.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  openMenu();
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
  for (const theme of themes) {
    expect(screen.getByRole("menuitemradio", { name: theme.label })).toHaveAttribute("aria-checked", String(theme.value === value));
  }
});

it.each(themes)("selects $value, persists it and updates Appearance using the existing theme store", ({ value, label }) => {
  localStorage.setItem(storageKey, value === "dark" ? "light" : "dark");
  render(<><ThemeMenu /><Appearance /></>);
  openMenu();
  fireEvent.click(screen.getByRole("menuitemradio", { name: label }));
  expect(localStorage.getItem(storageKey)).toBe(value);
  expect(document.documentElement.dataset.theme).toBe(value === "dark" ? "dark" : "light");
  expect(screen.getByRole("radio", { name: label })).toBeChecked();
  expect(screen.getByRole("button", { name: `Cambiar tema: ${label}` })).toBeInTheDocument();
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("synchronizes Appearance changes back to the header and preserves the preference on remount", () => {
  const view = render(<><ThemeMenu /><Appearance /></>);
  for (const { value, label } of themes) {
    fireEvent.click(screen.getByRole("radio", { name: label }));
    expect(screen.getByRole("button", { name: `Cambiar tema: ${label}` })).toBeInTheDocument();
    expect(localStorage.getItem(storageKey)).toBe(value);
  }
  view.unmount();
  render(<ThemeMenu />);
  expect(screen.getByRole("button", { name: "Cambiar tema: Sistema" })).toBeInTheDocument();
});

it("opens, navigates, selects and dismisses through the keyboard with focus returning to the trigger", async () => {
  render(<ThemeMenu />);
  const trigger = openMenu();
  const light = screen.getByRole("menuitemradio", { name: "Claro" });
  await waitFor(() => expect(light).toHaveFocus());
  fireEvent.keyDown(light, { key: "ArrowDown" });
  const dark = screen.getByRole("menuitemradio", { name: "Oscuro" });
  await waitFor(() => expect(dark).toHaveFocus());
  fireEvent.keyDown(dark, { key: "Enter" });
  expect(localStorage.getItem(storageKey)).toBe("dark");
  await waitFor(() => expect(trigger).toHaveFocus());
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const menu = screen.getByRole("menu");
  fireEvent.keyDown(menu, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  expect(trigger).toHaveFocus();
  expect(localStorage.getItem(storageKey)).toBe("dark");
});

it("uses system for an invalid stored value and responds to changes from another tab", () => {
  localStorage.setItem(storageKey, "invalid");
  render(<ThemeMenu />);
  expect(screen.getByRole("button", { name: "Cambiar tema: Sistema" })).toBeInTheDocument();
  act(() => {
    localStorage.setItem(storageKey, "dark");
    window.dispatchEvent(new StorageEvent("storage", { key: storageKey, newValue: "dark" }));
  });
  expect(screen.getByRole("button", { name: "Cambiar tema: Oscuro" })).toBeInTheDocument();
});

it.each(["light", "dark", "system"] as const)("migrates the legacy %s preference to the Falta Gente key", value => {
  localStorage.setItem(legacyStorageKey, value);
  render(<ThemeMenu />);
  expect(localStorage.getItem(storageKey)).toBe(value);
  expect(localStorage.getItem(legacyStorageKey)).toBeNull();
  expect(screen.getByRole("button", { name: `Cambiar tema: ${value === "light" ? "Claro" : value === "dark" ? "Oscuro" : "Sistema"}` })).toBeInTheDocument();
});

it("keeps the current key authoritative and removes the old key after its value is persisted", () => {
  localStorage.setItem(storageKey, "light");
  localStorage.setItem(legacyStorageKey, "dark");
  render(<ThemeMenu />);
  expect(screen.getByRole("button", { name: "Cambiar tema: Claro" })).toBeInTheDocument();
  expect(localStorage.getItem(storageKey)).toBe("light");
  expect(localStorage.getItem(legacyStorageKey)).toBeNull();
});

it("keeps the legacy preference when migration storage writes are blocked, then migrates after storage recovers", () => {
  localStorage.setItem(legacyStorageKey, "dark");
  const setItem = Storage.prototype.setItem;
  const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    if (key === storageKey) throw new Error("Blocked");
    return setItem.call(this, key, value);
  });
  const view = render(<ThemeMenu />);
  expect(screen.getByRole("button", { name: "Cambiar tema: Oscuro" })).toBeInTheDocument();
  expect(localStorage.getItem(storageKey)).toBeNull();
  expect(localStorage.getItem(legacyStorageKey)).toBe("dark");

  setSpy.mockRestore();
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: legacyStorageKey, newValue: "dark" })));
  expect(localStorage.getItem(storageKey)).toBe("dark");
  expect(localStorage.getItem(legacyStorageKey)).toBeNull();
  view.unmount();
});

it("keeps system preference synchronized with device color scheme changes", () => {
  let prefersDark = false;
  const media = new EventTarget() as unknown as MediaQueryList;
  Object.defineProperty(media, "matches", { get: () => prefersDark });
  Object.defineProperty(media, "media", { value: "(prefers-color-scheme: dark)" });
  Object.defineProperty(media, "onchange", { value: null, writable: true });
  vi.spyOn(window, "matchMedia").mockReturnValue(media);
  localStorage.setItem(storageKey, "system");
  render(<ThemeMenu />);
  expect(screen.getByRole("button", { name: "Cambiar tema: Sistema" })).toBeInTheDocument();
  expect(document.documentElement.dataset.theme).toBe("light");
  act(() => { prefersDark = true; media.dispatchEvent(new Event("change")); });
  expect(document.documentElement.dataset.theme).toBe("dark");
});

it("keeps an in-memory theme choice when persisting the new key fails", () => {
  localStorage.setItem(storageKey, "light");
  const setItem = Storage.prototype.setItem;
  const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    if (key === storageKey) throw new Error("Blocked");
    return setItem.call(this, key, value);
  });
  const view = render(<><ThemeMenu /><Appearance /></>);
  openMenu();
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Oscuro" }));
  expect(localStorage.getItem(storageKey)).toBe("light");
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(screen.getByRole("radio", { name: "Oscuro" })).toBeChecked();

  setSpy.mockRestore();
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: storageKey, newValue: "light" })));
  expect(screen.getByRole("button", { name: "Cambiar tema: Claro" })).toBeInTheDocument();
  view.unmount();
});
