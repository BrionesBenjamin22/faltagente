import { StrictMode, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Providers, sessionKey, useSession } from "./session";
import { SessionRecoveryNotice } from "./session-recovery-notice";

vi.mock("motion/react", async () => {
  const { createElement, Fragment } = await import("react");
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => createElement(Fragment, null, children),
    useReducedMotion: () => true,
    motion: { div: ({ initial: _initial, animate: _animate, exit: _exit, transition: _transition, ...props }: Record<string, unknown>) => {
      void _initial; void _animate; void _exit; void _transition;
      return createElement("div", props);
    } },
  };
});

let authenticated = false;
let fetchMock: ReturnType<typeof vi.fn>;
let refreshGate: Promise<void> | null = null;

function mockApi() {
  fetchMock = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/auth/csrf")) return new Response(JSON.stringify({ csrfToken: "test-csrf" }));
    if (path.endsWith("/auth/refresh")) {
      if (refreshGate) await refreshGate;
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
  refreshGate = null;
  vi.useFakeTimers();
  mockApi();
});

function RecoveryHarness() {
  const session = useSession();
  const client = useQueryClient();
  const [mounted, setMounted] = useState(true);
  function setAvailability(refreshAvailable: boolean) {
    client.setQueryData(sessionKey, { authenticated: false, accessExpiresAt: null, refreshAvailable, user: null });
  }
  return <>
    <button type="button" onClick={() => setMounted(value => !value)}>Alternar shell</button>
    <button type="button" onClick={() => setAvailability(true)}>Repetir consulta de recuperación</button>
    <button type="button" onClick={() => setAvailability(false)}>Cerrar episodio de recuperación</button>
    <button type="button" onClick={() => setAvailability(true)}>Iniciar nuevo episodio</button>
    <p data-testid="auth-state">{session.session?.authenticated ? "Cuenta activa" : "Visitante"}</p>
    <p data-testid="refresh-state">{session.session?.refreshAvailable ? "Refresh disponible" : "Sin refresh"}</p>
    <p data-testid="recovery-visible">{session.recoveryNoticeVisible ? "Aviso visible" : "Aviso oculto"}</p>
    {mounted ? <SessionRecoveryNotice
      visible={session.recoveryNoticeVisible}
      deadline={session.recoveryNoticeDeadline}
      description="Tu sesión finalizó. Recuperala para continuar donde estabas."
      actions={<><button className="button" disabled={session.pending} onClick={() => void session.refresh(true)}>Recuperar sesión</button><button className="button secondary" disabled={session.pending} onClick={() => void session.logout()}>Cerrar sesión</button></>}
      feedback={session.feedback}
      pending={session.pending}
      onDismiss={session.dismissRecoveryNotice}
    /> : null}
  </>;
}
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

it("expires only the visual recovery prompt after ten seconds without restarting across rerenders or shell remounts", async () => {
  render(<Providers><RecoveryHarness /></Providers>);
  await resolveQueries();

  const noticeName = "Recuperá tu sesión";
  expect(screen.getByRole("region", { name: noticeName })).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  fireEvent.click(screen.getByRole("button", { name: "Repetir consulta de recuperación" }));
  expect(screen.getByRole("region", { name: noticeName })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Alternar shell" }));
  expect(screen.queryByRole("region", { name: noticeName })).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  fireEvent.click(screen.getByRole("button", { name: "Alternar shell" }));
  expect(screen.getByRole("region", { name: noticeName })).toBeInTheDocument();
  expect(screen.getByTestId("session-recovery-progress")).toHaveStyle({ transform: "scaleX(0.4)" });

  await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
  expect(screen.queryByRole("region", { name: noticeName })).not.toBeInTheDocument();
  expect(screen.getByTestId("auth-state")).toHaveTextContent("Visitante");
  expect(screen.getByTestId("refresh-state")).toHaveTextContent("Refresh disponible");
  fireEvent.click(screen.getByRole("button", { name: "Alternar shell" }));
  fireEvent.click(screen.getByRole("button", { name: "Alternar shell" }));
  expect(screen.queryByRole("region", { name: noticeName })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Cerrar episodio de recuperación" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); await Promise.resolve(); });
  expect(screen.getByTestId("refresh-state")).toHaveTextContent("Sin refresh");
  fireEvent.click(screen.getByRole("button", { name: "Iniciar nuevo episodio" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); await Promise.resolve(); });
  expect(screen.getByTestId("recovery-visible")).toHaveTextContent("Aviso visible");
  expect(screen.getByRole("region", { name: noticeName })).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(9999); });
  expect(screen.getByRole("region", { name: noticeName })).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.queryByRole("region", { name: noticeName })).not.toBeInTheDocument();
});

it("hides the prompt at ten seconds without aborting an in-flight recovery action", async () => {
  let release!: () => void;
  refreshGate = new Promise<void>(resolve => { release = resolve; });
  render(<Providers><RecoveryHarness /></Providers>);
  await resolveQueries();

  fireEvent.click(screen.getByRole("button", { name: "Recuperar sesión" }));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(screen.getByRole("button", { name: "Recuperar sesión" })).toBeDisabled();
  await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
  expect(screen.queryByRole("region", { name: "Recuperá tu sesión" })).not.toBeInTheDocument();
  expect(screen.getByTestId("auth-state")).toHaveTextContent("Visitante");

  await act(async () => { release(); await Promise.resolve(); await Promise.resolve(); await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByTestId("auth-state")).toHaveTextContent("Cuenta activa");
  expect(screen.queryByRole("region", { name: "Recuperá tu sesión" })).not.toBeInTheDocument();
  expect(screen.getByText("Sesión renovada correctamente.")).toBeInTheDocument();
});

it("lets the close button dismiss only the expired prompt without clearing session state", async () => {
  render(<Providers><RecoveryHarness /></Providers>);
  await resolveQueries();
  fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso de sesión" }));

  expect(screen.queryByRole("region", { name: "Recuperá tu sesión" })).not.toBeInTheDocument();
  expect(screen.getByTestId("auth-state")).toHaveTextContent("Visitante");
  expect(screen.getByTestId("refresh-state")).toHaveTextContent("Refresh disponible");
  fireEvent.click(screen.getByRole("button", { name: "Alternar shell" }));
  fireEvent.click(screen.getByRole("button", { name: "Alternar shell" }));
  expect(screen.queryByRole("region", { name: "Recuperá tu sesión" })).not.toBeInTheDocument();
});
