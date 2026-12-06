import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmationSuccess } from "./confirmation-success";

const onContinue = vi.fn();
const onRetry = vi.fn(async () => {});

beforeEach(() => {
  onContinue.mockClear();
  onRetry.mockClear();
  vi.useFakeTimers();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => window.setTimeout(() => callback(Date.now()), 16));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(handle => window.clearTimeout(handle));
  vi.spyOn(window, "clearTimeout");
  vi.spyOn(window, "matchMedia").mockReturnValue({ matches: false, media: "", onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function view(props: Partial<React.ComponentProps<typeof ConfirmationSuccess>> = {}) {
  return render(<ConfirmationSuccess
    title="¡Email verificado!"
    description="Tu dirección de email fue verificada correctamente"
    information="Te redirigiremos en 3 segundos."
    actionLabel="Continuar"
    ready
    countdownKey="home"
    onRetry={onRetry}
    onContinue={onContinue}
    {...props}
  />);
}

it("keeps the bar at zero and action disabled until the caller resolves its destination", () => {
  const rendered = view({ ready: false, countdownKey: null, information: "Estamos comprobando tu sesión…" });
  expect(screen.getByText("Estamos comprobando tu sesión…")).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();

  rendered.rerender(<ConfirmationSuccess title="¡Email verificado!" description="Tu dirección de email fue verificada correctamente" information="Te redirigiremos en 3 segundos." actionLabel="Continuar" ready countdownKey="login" onRetry={onRetry} onContinue={onContinue} />);
  expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled();
});

it("focuses and announces the success heading", () => {
  view();
  expect(screen.getByRole("heading", { name: /Email verificado!/ })).toHaveFocus();
  expect(screen.getByRole("heading", { name: /Email verificado!/ })).toHaveAttribute("aria-live", "polite");
});

it("uses elapsed time for progress and redirects at the 3000ms deadline", () => {
  view();
  act(() => { vi.advanceTimersByTime(1_500); });
  const middleProgress = Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"));
  expect(middleProgress).toBeGreaterThan(40);
  expect(middleProgress).toBeLessThan(60);
  act(() => { vi.advanceTimersByTime(1_499); });
  expect(onContinue).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  expect(onContinue).toHaveBeenCalledTimes(1);
});

it("cancels both timers and animation frame before a single manual continuation", () => {
  view();
  const button = screen.getByRole("button", { name: "Continuar" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(onContinue).toHaveBeenCalledTimes(1);
  expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(1);
  expect(window.clearTimeout).toHaveBeenCalledTimes(2);
  act(() => { vi.advanceTimersByTime(3_000); });
  expect(onContinue).toHaveBeenCalledTimes(1);
});

it("restarts the deadline when the resolved destination changes", () => {
  const rendered = view();
  act(() => { vi.advanceTimersByTime(1_500); });
  rendered.rerender(<ConfirmationSuccess title="¡Email verificado!" description="Tu dirección de email fue verificada correctamente" information="Nuevo destino" actionLabel="Continuar" ready countdownKey="login" onRetry={onRetry} onContinue={onContinue} />);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  act(() => { vi.advanceTimersByTime(2_999); });
  expect(onContinue).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(1); });
  expect(onContinue).toHaveBeenCalledTimes(1);
});

it("uses discrete progress updates when reduced motion is requested", () => {
  vi.mocked(window.matchMedia).mockReturnValue({ matches: true, media: "(prefers-reduced-motion: reduce)", onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true });
  const frame = vi.mocked(window.requestAnimationFrame);
  view();
  expect(frame).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "33");
  expect(frame).not.toHaveBeenCalled();
});

it("retries a failed external action without enabling navigation", async () => {
  view({ ready: false, countdownKey: null, error: "No pudimos comprobar la sesión.", retryLabel: "Reintentar sesión" });
  expect(screen.getByRole("alert")).toHaveTextContent("No pudimos comprobar la sesión.");
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar sesión" })); });
  expect(onRetry).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(3_000); });
  expect(onContinue).not.toHaveBeenCalled();
});

it("clears its countdown after unmount", () => {
  const rendered = view();
  rendered.unmount();
  act(() => { vi.advanceTimersByTime(3_000); });
  expect(onContinue).not.toHaveBeenCalled();
});
