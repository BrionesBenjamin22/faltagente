import { StrictMode, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Providers, sessionKey, useSession } from "./session";

vi.mock("motion/react", async () => {
  const { createElement, Fragment } = await import("react");
  return {
    AnimatePresence: Fragment,
    useReducedMotion: () => true,
    motion: { div: ({ initial: _initial, animate: _animate, exit: _exit, transition: _transition, ...props }: Record<string, unknown>) => {
      void _initial; void _animate; void _exit; void _transition;
      return createElement("div", props);
    } },
  };
});

let authenticated = false;
let fetchMock: ReturnType<typeof vi.fn>;

function mockApi() {
  fetchMock = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/auth/csrf")) return new Response(JSON.stringify({ csrfToken: "test-csrf" }));
    if (path.endsWith("/auth/refresh")) {
      authenticated = true;
      return new Response(JSON.stringify({ message: "OK" }));
    }
    return new Response(JSON.stringify({
      authenticated,
      accessExpiresAt: authenticated ? new Date(Date.now() + 60_000).toISOString() : null,
      refreshAvailable: !authenticated,
      user: authenticated ? { id: "test-user", name: "Test" } : null,
    }));
  });
  vi.stubGlobal("fetch", fetchMock);
}

function Harness() {
  const session = useSession();
  const client = useQueryClient();
  const [page, setPage] = useState("Inicio");
  return <>
    <button type="button" onClick={() => void session.refresh(true)}>Recuperar sesión</button>
    <button type="button" onClick={() => void session.refresh()}>Renovar sesión</button>
    <button type="button" onClick={() => setPage(current => current === "Inicio" ? "Otra página" : "Inicio")}>Navegar</button>
    <button type="button" onClick={() => client.setQueryData(sessionKey, { authenticated: false, accessExpiresAt: null, refreshAvailable: true, user: null })}>Iniciar otra recuperación</button>
    <p>{page}</p>
    <p>{session.session?.authenticated ? "Cuenta activa" : "Visitante"}</p>
    <p data-testid="feedback">{session.feedback}</p>
  </>;
}

beforeEach(() => {
  authenticated = false;
  vi.useFakeTimers();
  mockApi();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function resolveQueries() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
  });
}

async function recover(action = "Recuperar sesión") {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: action }));
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(0);
  });
}

it("shows one three-second recovery notice without restarting on rerender or navigation", async () => {
  render(<StrictMode><Providers><Harness /></Providers></StrictMode>);
  await resolveQueries();
  await recover();

  const message = "Sesión renovada correctamente.";
  expect(screen.getByText("Cuenta activa")).toBeInTheDocument();
  expect(screen.getByTestId("feedback")).toBeEmptyDOMElement();
  expect(screen.getAllByText(message)).toHaveLength(1);
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/refresh"))).toHaveLength(1);

  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  const toast = screen.getByText(message).closest("[data-variant]")!;
  expect(toast.querySelector('[aria-hidden="true"] div')).toHaveStyle({ transform: "scaleX(0.5)" });
  fireEvent.click(screen.getByRole("button", { name: "Navegar" }));
  expect(screen.getByText("Otra página")).toBeInTheDocument();
  expect(screen.getAllByText(message)).toHaveLength(1);

  await act(async () => { await vi.advanceTimersByTimeAsync(1499); });
  expect(screen.getByText(message)).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  expect(screen.getByText("Cuenta activa")).toBeInTheDocument();
});

it("manual close and unmount clear the notice timer without clearing authentication, and a later recovery notifies again", async () => {
  const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
  const view = render(<Providers><Harness /></Providers>);
  await resolveQueries();
  await recover();

  const message = "Sesión renovada correctamente.";
  fireEvent.click(screen.getByRole("button", { name: "Cerrar notificación" }));
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  const clearCallsAfterClose = clearIntervalSpy.mock.calls.length;
  expect(screen.getByText("Cuenta activa")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Iniciar otra recuperación" }));
  await recover();
  expect(screen.getAllByText(message)).toHaveLength(1);
  view.unmount();
  expect(clearIntervalSpy.mock.calls.length).toBeGreaterThan(clearCallsAfterClose);
});

it("keeps authenticated renewals in their existing inline feedback path", async () => {
  authenticated = true;
  render(<Providers><Harness /></Providers>);
  await resolveQueries();
  await recover("Renovar sesión");

  expect(screen.getByTestId("feedback")).toHaveTextContent("Sesión renovada correctamente.");
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByText("Cuenta activa")).toBeInTheDocument();
});
