import { StrictMode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EmailAction } from "./email-action";
import { ApiError } from "@/lib/http";

const { replace, resetPassword, synchronize, session, readValues } = vi.hoisted(() => ({
  replace: vi.fn(), resetPassword: vi.fn(), synchronize: vi.fn(),
  session: { authenticated: false }, readValues: vi.fn(),
}));
vi.mock("react-hook-form", async importOriginal => {
  const original = await importOriginal<typeof import("react-hook-form")>();
  return { ...original, useForm(...args: Parameters<typeof original.useForm>) {
    const form = original.useForm(...args);
    readValues.mockImplementation(() => form.getValues());
    return form;
  } };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./service", () => ({ authService: { reset: resetPassword } }));
vi.mock("./session", () => ({ useSession: () => ({ session, synchronize }) }));

beforeEach(() => {
  vi.useFakeTimers();
  replace.mockReset();
  resetPassword.mockReset().mockResolvedValue({ message: "OK" });
  synchronize.mockReset().mockResolvedValue(undefined);
  session.authenticated = false;
  window.history.replaceState({}, "", "/auth/reset-password#token=reset-test-token");
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => window.setTimeout(() => callback(Date.now()), 16));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(handle => window.clearTimeout(handle));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

async function submit(password = "Valid password 123!") {
  fireEvent.change(screen.getByLabelText("Nueva contraseña"), { target: { value: password } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Guardar contraseña" })); });
}

it("waits for backend success, clears the password, unmounts the form and focuses confirmation before session sync finishes", async () => {
  let complete!: () => void;
  resetPassword.mockImplementation(() => new Promise<void>(resolve => { complete = resolve; }));
  synchronize.mockImplementation(() => new Promise(() => {}));
  const view = render(<StrictMode><EmailAction mode="reset" /></StrictMode>);
  const password = screen.getByLabelText("Nueva contraseña");
  password.focus();
  await submit();
  expect(password).toHaveFocus();
  expect(screen.getByRole("button", { name: "Un momento…" })).toBeDisabled();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(resetPassword).toHaveBeenCalledExactlyOnceWith("reset-test-token", "Valid password 123!");
  await act(async () => { complete(); });
  const heading = screen.getByRole("heading", { name: "¡Contraseña actualizada!" });
  expect(heading).toHaveFocus();
  expect(heading).toHaveAttribute("aria-live", "polite");
  expect(password).not.toBeInTheDocument();
  expect(readValues()).toEqual({ email: "", password: "" });
  expect(view.container.querySelector("form")).toBeNull();
  expect(screen.queryByText("Entre 8 y 128 caracteres.")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Guardar contraseña" })).not.toBeInTheDocument();
  expect(screen.queryByText("Contraseña actualizada correctamente. Ingrese con su nueva contraseña.")).not.toBeInTheDocument();
  expect(screen.getByText("Tu contraseña se actualizó correctamente. Ya podés ingresar con tu nueva contraseña")).toBeInTheDocument();
  expect(screen.getByText("Te estamos redirigiendo al inicio de sesión")).toBeInTheDocument();
  expect(synchronize).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(2_999); });
  expect(replace).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(1); });
  expect(replace).toHaveBeenCalledExactlyOnceWith("/auth/login");
});

it.each([false, true])("continues immediately to Login exactly once regardless of authenticated=%s", async authenticated => {
  session.authenticated = authenticated;
  render(<EmailAction mode="reset" />);
  await submit();
  const button = screen.getByRole("button", { name: "Ir a iniciar sesión" });
  fireEvent.click(button);
  fireEvent.click(button);
  act(() => { vi.advanceTimersByTime(3_100); });
  expect(replace).toHaveBeenCalledExactlyOnceWith("/auth/login");
});

it("preserves successful reset and navigation when the existing session synchronization fails", async () => {
  synchronize.mockRejectedValue(new Error("Session unavailable"));
  render(<EmailAction mode="reset" />);
  await submit();
  expect(screen.getByRole("heading", { name: "¡Contraseña actualizada!" })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(3_000); });
  expect(replace).toHaveBeenCalledExactlyOnceWith("/auth/login");
});

it.each([
  new ApiError(400, "TOKEN_INVALID", "Este enlace expiró."),
  new ApiError(400, "INVALID_TOKEN", "El enlace no es válido."),
  new ApiError(500, "INTERNAL_SERVER_ERROR", "private server detail"),
])("keeps the existing error behavior and never confirms or redirects after $code", async error => {
  resetPassword.mockRejectedValue(error);
  render(<EmailAction mode="reset" />);
  await submit();
  expect(screen.getByRole("alert")).toHaveTextContent(error.status < 500 ? `Lo sentimos! ${error.message}` : "Lo sentimos! No pudimos recuperar su información. Intente nuevamente.");
  expect(screen.getByLabelText("Nueva contraseña")).toHaveValue("Valid password 123!");
  expect(screen.getByRole("button", { name: "Guardar contraseña" })).toBeEnabled();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(synchronize).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(3_100); });
  expect(replace).not.toHaveBeenCalled();
});

it("retains field validation without calling the backend", async () => {
  render(<EmailAction mode="reset" />);
  await submit("short");
  expect(screen.getByText("Utilice al menos 8 caracteres.")).toBeInTheDocument();
  expect(screen.getByLabelText("Nueva contraseña")).toHaveAttribute("aria-invalid", "true");
  expect(resetPassword).not.toHaveBeenCalled();
});

it("does not confirm a missing token", async () => {
  window.history.replaceState({}, "", "/auth/reset-password");
  render(<EmailAction mode="reset" />);
  await submit();
  expect(screen.getByRole("alert")).toHaveTextContent("Falta el enlace de confirmación.");
  expect(resetPassword).not.toHaveBeenCalled();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
});

it("cancels the reset countdown when unmounted", async () => {
  const view = render(<EmailAction mode="reset" />);
  await submit();
  view.unmount();
  act(() => { vi.advanceTimersByTime(3_100); });
  expect(replace).not.toHaveBeenCalled();
});

it("cancels the countdown on a new link and starts a clean password form", async () => {
  render(<EmailAction mode="reset" />);
  await submit();
  act(() => {
    window.history.replaceState({}, "", "/auth/reset-password#token=new-token");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(screen.getByLabelText("Nueva contraseña")).toHaveValue("");
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(3_100); });
  expect(replace).not.toHaveBeenCalled();
  await submit("Another password 123!");
  expect(resetPassword).toHaveBeenLastCalledWith("new-token", "Another password 123!");
  expect(screen.getByRole("heading", { name: "¡Contraseña actualizada!" })).toBeInTheDocument();
});

it("ignores an older reset response after capturing a new link", async () => {
  let complete!: () => void;
  resetPassword.mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve; }));
  render(<EmailAction mode="reset" />);
  await submit();
  act(() => {
    window.history.replaceState({}, "", "/auth/reset-password#token=new-token");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await act(async () => { complete(); });
  expect(screen.getByLabelText("Nueva contraseña")).toHaveValue("");
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(synchronize).not.toHaveBeenCalled();
  await submit();
  expect(resetPassword).toHaveBeenLastCalledWith("new-token", "Valid password 123!");
  expect(screen.getByRole("heading", { name: "¡Contraseña actualizada!" })).toBeInTheDocument();
});
