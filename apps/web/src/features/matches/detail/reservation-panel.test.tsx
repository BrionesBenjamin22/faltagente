import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReservationPanel } from "./reservation-panel";
import { reservationsService, type Reservation, type ReservationHistoryItem } from "./reservations-service";
import { waitlistService } from "@/features/waitlist/service";
import { ApiError } from "@/lib/http";
import type { MatchDetail } from "../types";
const state = vi.hoisted(() => ({ userId: "player" as string | null }));
vi.mock("@/features/auth/session", () => ({ useSession: () => ({ session: { authenticated: !!state.userId, user: state.userId ? { id: state.userId } : null }, isPending: false, isError: false }) }));
const match: MatchDetail = { id: "match", sport: { id: "sport", name: "Fútbol", slug: "futbol" }, sportFormat: null, startsAt: "2099-01-01T20:00:00Z", location: { id: "loc", name: "Tolosa" }, placeName: "Cancha", address: "1 y 2", pricePerPerson: "100", availablePlaces: 2, description: null, status: "OPEN", organizer: { id: "organizer", name: "Ana" } };
function open(value = match, client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  const view = render(<QueryClientProvider client={client}><ReservationPanel match={value} /></QueryClientProvider>);
  return { ...view, client };
}
beforeEach(() => { vi.spyOn(reservationsService, "organizer").mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 9, hasMore: false }); state.userId = "player"; vi.spyOn(waitlistService, "mine").mockResolvedValue(null); vi.spyOn(reservationsService, "history").mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 3, matchCancellation: null, hasMore: false }); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("offers guests login without requesting private reservations", () => {
  state.userId = null;
  const mine = vi.spyOn(reservationsService, "mine");
  open();
  expect(screen.getByRole("link", { name: "Ingresar para inscribirme" })).toHaveAttribute("href", "/auth/login");
  expect(mine).not.toHaveBeenCalled();
});
it("reserves selected places, disables duplicates and refreshes availability", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  let finish!: (value: Reservation) => void;
  const create = vi.spyOn(reservationsService, "create").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { client } = open();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const quantity = await screen.findByRole("spinbutton", { name: "Cantidad de lugares" });
  fireEvent.click(screen.getByRole("button", { name: "Aumentar cantidad de lugares" }));
  fireEvent.click(screen.getByRole("button", { name: "Inscribirme" }));
  expect(await screen.findByRole("button", { name: "Confirmando…" })).toBeDisabled();
  expect(quantity).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("button", { name: "Aumentar cantidad de lugares" })).toBeDisabled();
  expect(create).toHaveBeenCalledExactlyOnceWith("match", 2);
  finish({ id: "reservation", matchId: "match", places: 2, createdAt: "2098-01-01", version: 1, originalPlaces: 2 });
  expect(await screen.findByText("Inscripción confirmada")).toBeInTheDocument();
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuenow", "2");
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["matches"] });
});
it("waits for the private reservation lookup before showing the initial stepper", async () => {
  let finish!: (value: null) => void;
  vi.spyOn(reservationsService, "mine").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  open();
  expect(screen.getByText("Consultando inscripción…")).toHaveAttribute("role", "status");
  expect(screen.queryByRole("spinbutton", { name: "Cantidad de lugares" })).not.toBeInTheDocument();
  finish(null);
  expect(await screen.findByRole("spinbutton", { name: "Cantidad de lugares" })).toHaveAttribute("aria-valuenow", "1");
});
it("rehydrates confirmed reservations even when full", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue({ id: "r", matchId: "match", places: 1, createdAt: "2098-01-01", version: 1, originalPlaces: 2 });
  open({ ...match, availablePlaces: 0 });
  expect(await screen.findByText("Inscripción confirmada")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Inscribirme" })).not.toBeInTheDocument();
});
it("shows a one place confirmed reservation with both stepper controls disabled", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue({ ...reservation, places: 1 });
  open({ ...match, availablePlaces: 0 });
  expect(await screen.findByText("Titular: Vos")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reducir lugares reservados" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Aumentar lugares reservados" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancelar toda la reserva" })).toBeEnabled();
});
it("uses the same accessible stepper for initial registration with minimum and availability limits", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  const create = vi.spyOn(reservationsService, "create").mockResolvedValue({ ...reservation, places: 2 });
  open();
  const quantity = await screen.findByRole("spinbutton", { name: "Cantidad de lugares" });
  expect(quantity).toHaveAttribute("aria-valuenow", "1");
  expect(quantity).toHaveAttribute("aria-valuemin", "1");
  expect(quantity).toHaveAttribute("aria-valuemax", "2");
  expect(screen.getByRole("button", { name: "Reducir cantidad de lugares" })).toBeDisabled();
  fireEvent.keyDown(quantity, { key: "ArrowUp" });
  expect(quantity).toHaveAttribute("aria-valuenow", "2");
  expect(screen.getByRole("button", { name: "Aumentar cantidad de lugares" })).toBeDisabled();
  fireEvent.keyDown(quantity, { key: "ArrowUp" });
  expect(quantity).toHaveAttribute("aria-valuenow", "2");
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Inscribirme" }));
  await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith("match", 2));
});
it.each([{ status: "CANCELLED" as const }, { startsAt: "2000-01-01" }])("keeps the confirmed stepper informational when the match is inactive", async changes => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue({ ...reservation, places: 3 });
  open({ ...match, ...changes });
  const stepper = await screen.findByRole("spinbutton", { name: "Lugares reservados" });
  expect(stepper).toHaveAttribute("aria-disabled", "true");
  expect(stepper).toHaveAttribute("aria-valuemin", "1");
  expect(stepper).toHaveAttribute("aria-valuemax", "3");
  expect(screen.getByRole("button", { name: "Reducir lugares reservados" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Aumentar lugares reservados" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Cancelar toda la reserva" })).not.toBeInTheDocument();
  expect(screen.queryByText(/Cambio pendiente/)).not.toBeInTheDocument();
});
it("keeps stepper changes provisional, allows manual restoration without a request", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue({ ...reservation, places: 3 });
  const update = vi.spyOn(reservationsService, "updatePlaces");
  open();
  expect(await screen.findByText("Titular: Vos")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reducir lugares reservados" }));
  expect(screen.getByRole("button", { name: "Modificar reserva" })).toBeInTheDocument();
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuenow", "2");
  fireEvent.click(screen.getByRole("button", { name: "Aumentar lugares reservados" }));
  expect(screen.queryByText(/Cambio pendiente/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reducir lugares reservados" }));
  fireEvent.click(screen.getByRole("button", { name: "Aumentar lugares reservados" }));
  expect(screen.queryByText(/Cambio pendiente/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Modificar reserva" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Descartar" })).not.toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
});
it("supports keyboard spinbutton changes and clamps a draft when refreshed reservation data shrinks", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue({ ...reservation, places: 3 });
  const { client } = open();
  const spinbutton = await screen.findByRole("spinbutton", { name: "Lugares reservados" });
  expect(spinbutton).toHaveAttribute("aria-valuenow", "3");
  fireEvent.keyDown(spinbutton, { key: "ArrowDown" });
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuenow", "2");
  expect(screen.getByRole("button", { name: "Modificar reserva" })).toBeInTheDocument();
  client.setQueryData(["reservations", "me", "player", "match"], { ...reservation, places: 1, version: 2 });
  await waitFor(() => expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuemax", "1"));
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuenow", "1");
  expect(screen.queryByText(/Cambio pendiente/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Modificar reserva" })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("spinbutton", { name: "Lugares reservados" }), { key: "ArrowDown" });
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuenow", "1");
});
it("closes a stale review and restores actions when the reservation version refreshes", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(reservation);
  const { client } = open();
  const spinbutton = await screen.findByRole("spinbutton", { name: "Lugares reservados" });
  fireEvent.click(screen.getByRole("button", { name: "Reducir lugares reservados" }));
  fireEvent.click(screen.getByRole("button", { name: "Modificar reserva" }));
  expect(screen.getByRole("heading", { name: "Confirmá la modificación" })).toBeInTheDocument();
  client.setQueryData(["reservations", "me", "player", "match"], { ...reservation, version: 2 });
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Confirmá la modificación" })).not.toBeInTheDocument());
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuenow", "2");
  expect(screen.getByRole("button", { name: "Reducir lugares reservados" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Reducir lugares reservados" }));
  expect(screen.getByRole("button", { name: "Modificar reserva" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Aumentar lugares reservados" }));
  expect(screen.getByRole("button", { name: "Cancelar toda la reserva" })).toBeEnabled();
  expect(spinbutton).not.toBeInTheDocument();
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toBeInTheDocument();
});
it("confirms a reduction explicitly, keeps the draft after error and updates only on success", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue({ ...reservation, places: 3 });
  const cancel = vi.spyOn(reservationsService, "cancel");
  const update = vi.spyOn(reservationsService, "updatePlaces").mockRejectedValueOnce(new ApiError(503, "UNAVAILABLE", "offline")).mockResolvedValueOnce({ ...reservation, places: 2, version: 2 });
  open();
  await screen.findByText("Titular: Vos");
  fireEvent.click(screen.getByRole("button", { name: "Reducir lugares reservados" }));
  fireEvent.click(screen.getByRole("button", { name: "Modificar reserva" }));
  expect(screen.getByRole("heading", { name: "Confirmá la modificación" })).toHaveFocus();
  expect(screen.getByText("Reserva actual").nextElementSibling).toHaveTextContent("3lugares");
  expect(screen.getByText("Nueva reserva").nextElementSibling).toHaveTextContent("2lugares");
  expect(screen.queryByRole("spinbutton", { name: "Lugares reservados" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reducir lugares reservados" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  await waitFor(() => expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveFocus());
  expect(screen.getByRole("spinbutton", { name: "Lugares reservados" })).toHaveAttribute("aria-valuenow", "3");
  expect(screen.queryByRole("button", { name: "Modificar reserva" })).not.toBeInTheDocument();
  expect(cancel).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Reducir lugares reservados" }));
  fireEvent.click(screen.getByRole("button", { name: "Modificar reserva" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmar modificación" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Lo sentimos!");
  expect(screen.getByRole("heading", { name: "Confirmá la modificación" })).toBeInTheDocument();
  expect(screen.getByText("Reserva actual").nextElementSibling).toHaveTextContent("3lugares");
  expect(screen.getByText("Nueva reserva").nextElementSibling).toHaveTextContent("2lugares");
  expect(screen.queryByRole("spinbutton", { name: "Lugares reservados" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reducir lugares reservados" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("3 lugares reservados")).toHaveTextContent("3");
  expect(update).toHaveBeenCalledExactlyOnceWith("match", "r", { expectedVersion: 1, places: 2 });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar modificación" }));
  expect(await screen.findByText("Lugares reducidos correctamente.")).toBeInTheDocument();
  expect(update).toHaveBeenCalledTimes(2);
});
it.each([
  { value: { ...match, organizer: { id: "player", name: "Ana" } }, text: "Organizás este partido. No podés reservar lugares en él." },
  { value: { ...match, availablePlaces: 0 }, text: "El partido está completo." },
  { value: { ...match, startsAt: "2000-01-01" }, text: "Este partido ya no admite inscripciones." },
  { value: { ...match, status: "CLOSED" as const }, text: "Este partido ya no admite inscripciones." },
])("prevents unavailable booking: $text", async ({ value, text }) => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  open(value);
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(screen.queryByLabelText("Cantidad de lugares")).not.toBeInTheDocument();
});
it("refreshes capacity on conflict and permits retry", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  vi.spyOn(reservationsService, "create").mockRejectedValue(new ApiError(409, "MATCH_FULL", "full"));
  const { client } = open();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  fireEvent.click(await screen.findByRole("button", { name: "Inscribirme" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Ya no quedan suficientes lugares");
  await waitFor(() => expect(screen.getByRole("button", { name: "Inscribirme" })).toBeEnabled());
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["matches"] });
});
it("explains the daily participation restriction and links to the user's matches", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  vi.spyOn(reservationsService, "create").mockRejectedValue(new ApiError(409, "DAILY_PARTICIPATION_CONFLICT", "conflict"));
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Inscribirme" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("como jugador u organizador");
  expect(screen.getByRole("link", { name: "Ver mis partidos" })).toHaveAttribute("href", "/mis-partidos");
  expect(screen.queryByText("Inscripción confirmada")).not.toBeInTheDocument();
});
it("keeps private reservation cache separate for each user", async () => {
  const mine = vi.spyOn(reservationsService, "mine").mockResolvedValueOnce({ id: "r", matchId: "match", places: 1, createdAt: "2098-01-01", version: 1, originalPlaces: 2 }).mockResolvedValueOnce(null);
  const { client, unmount } = open();
  expect(await screen.findByText("Inscripción confirmada")).toBeInTheDocument();
  unmount(); state.userId = "another-player";
  open(match, client);
  expect(await screen.findByRole("spinbutton", { name: "Cantidad de lugares" })).toBeInTheDocument();
  expect(screen.queryByText("Inscripción confirmada")).not.toBeInTheDocument();
  expect(mine).toHaveBeenCalledTimes(2);
});
it("uses fresh CSRF token and credentials for reservation creation", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "csrf-test" }))).mockResolvedValueOnce(new Response(JSON.stringify({ id: "r", matchId: "match", places: 2, createdAt: "2098-01-01", version: 1, originalPlaces: 2 })));
  vi.stubGlobal("fetch", fetch);
  await reservationsService.create("match", 2);
  expect(fetch).toHaveBeenNthCalledWith(1, expect.stringContaining("/auth/csrf"), expect.objectContaining({ credentials: "include" }));
  expect(fetch).toHaveBeenNthCalledWith(2, expect.stringContaining("/matches/match/reservations"), expect.objectContaining({ method: "POST", credentials: "include", headers: expect.objectContaining({ "X-CSRF-Token": "csrf-test" }), body: JSON.stringify({ places: 2 }) }));
});
it("limits initial reservation to 100 places and keeps changes local until submission", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  const create = vi.spyOn(reservationsService, "create").mockResolvedValue({ ...reservation, places: 100, originalPlaces: 100 });
  open({ ...match, availablePlaces: 200 });
  const quantity = await screen.findByRole("spinbutton", { name: "Cantidad de lugares" });
  expect(quantity).toHaveAttribute("aria-valuemax", "100");
  const increase = screen.getByRole("button", { name: "Aumentar cantidad de lugares" });
  for (let count = 1; count < 100; count++) fireEvent.click(increase);
  expect(quantity).toHaveAttribute("aria-valuenow", "100");
  expect(screen.getByRole("button", { name: "Aumentar cantidad de lugares" })).toBeDisabled();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Inscribirme" }));
  await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith("match", 100));
}, 20000);
it("retries a failed private reservation lookup before enabling booking", async () => {
  vi.spyOn(reservationsService, "mine").mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(null);
  open();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Inscribirme" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("spinbutton", { name: "Cantidad de lugares" })).toBeInTheDocument();
});

const reservation: Reservation = { id: "r", matchId: "match", places: 2, createdAt: "2098-01-01", version: 1, originalPlaces: 2 };
const cancelledReservation = { ...reservation, status: "CANCELLED" as const, cancellationSource: "USER" as const, cancelledAt: "2098-01-02", cancellationReason: "No puedo asistir" };
it("lets the player desist and restores focus without cancelling", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(reservation);
  const cancel = vi.spyOn(reservationsService, "cancel");
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar toda la reserva" }));
  expect(screen.getByText(/Se liberarán 2 lugares/)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Cancelar reserva" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Volver" }));
  expect(screen.getByRole("button", { name: "Cancelar toda la reserva" })).toHaveFocus();
  expect(cancel).not.toHaveBeenCalled();
});
it("cancels all places, blocks duplicate submissions, refreshes history and offers rebooking", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValueOnce(reservation).mockResolvedValue(null);
  let finish!: (value: ReservationHistoryItem) => void;
  const cancel = vi.spyOn(reservationsService, "cancel").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { client } = open();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar toda la reserva" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmar cancelación" }));
  expect(await screen.findByRole("button", { name: "Cancelando…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Volver" })).toBeDisabled();
  expect(cancel).toHaveBeenCalledExactlyOnceWith("match", "r");
  finish(cancelledReservation);
  expect(await screen.findByText("Reserva cancelada correctamente")).toHaveFocus();
  expect(await screen.findByRole("button", { name: "Inscribirme" })).toBeInTheDocument();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["reservation-history", "player", "match"] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["match-management", "organizer", "match"] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["organized-matches"] });
});
it("permits retrying total cancellation after a recoverable server error", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(reservation);
  vi.spyOn(reservationsService, "cancel").mockRejectedValue(new ApiError(503, "UNAVAILABLE", "unavailable"));
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar toda la reserva" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmar cancelación" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Lo sentimos!");
  expect(screen.queryByLabelText("Motivo de cancelación (opcional)")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirmar cancelación" })).toBeEnabled();
});
it("retries a failed history lookup without blocking registration", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  vi.mocked(reservationsService.history).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ items: [cancelledReservation], total: 1, page: 1, pageSize: 3, matchCancellation: null, hasMore: false });
  open();
  expect(await screen.findByRole("button", { name: "Inscribirme" })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar historial de reservas" }));
  expect(await screen.findByText("No puedo asistir")).toBeInTheDocument();
});
it.each([{ status: "CANCELLED" as const }, { startsAt: "2000-01-01" }])("hides cancellation after start or match cancellation", async changes => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(reservation);
  open({ ...match, ...changes });
  await screen.findByText("Inscripción confirmada");
  expect(screen.queryByRole("button", { name: "Cancelar toda la reserva" })).not.toBeInTheDocument();
});
it("shows private history with pagination and safe text reasons", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  const history = vi.mocked(reservationsService.history).mockResolvedValueOnce({ items: [cancelledReservation], total: 4, page: 1, pageSize: 3, matchCancellation: null, hasMore: true }).mockResolvedValueOnce({ items: [{ ...cancelledReservation, id: "old", cancellationReason: "<script>private</script>" }], total: 4, page: 2, pageSize: 3, matchCancellation: null, hasMore: false });
  open();
  expect(await screen.findByText("No puedo asistir")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Página anterior" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
  expect(await screen.findByText("<script>private</script>")).toBeInTheDocument();
  expect(history).toHaveBeenLastCalledWith("match", 2);
  expect(screen.getByRole("button", { name: "Página siguiente" })).toBeDisabled();
});
it("uses a fresh CSRF token and concrete reservation identifier when cancelling", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "csrf-test" }))).mockResolvedValueOnce(new Response(JSON.stringify(cancelledReservation)));
  vi.stubGlobal("fetch", fetch);
  await reservationsService.cancel("match", "old/reservation");
  expect(fetch).toHaveBeenNthCalledWith(2, expect.stringContaining("/matches/match/reservations/old%2Freservation/cancel"), expect.objectContaining({ method: "POST", credentials: "include", cache: "no-store", headers: expect.objectContaining({ "X-CSRF-Token": "csrf-test" }), body: JSON.stringify({}) }));
});

it("shows organizer cancellation context across history pages only when provided by the private API", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  const matchCancellation = { cancelledAt: "2098-01-02", reason: "<script>Lluvia</script>" };
  vi.mocked(reservationsService.history).mockResolvedValueOnce({ items: [{ ...cancelledReservation, cancellationSource: "MATCH", cancellationReason: null }], total: 4, page: 1, pageSize: 3, hasMore: true, matchCancellation }).mockResolvedValueOnce({ items: [cancelledReservation], total: 4, page: 2, pageSize: 3, hasMore: false, matchCancellation });
  open({ ...match, status: "CANCELLED" });
  expect(await screen.findByRole("heading", { name: "Partido cancelado por el organizador" })).toBeInTheDocument();
  expect(screen.getByText("Cancelada por el organizador")).toBeInTheDocument();
  expect(screen.getByText("<script>Lluvia</script>")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Inscribirme" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
  expect(await screen.findByText("Cancelaste tu reserva")).toBeInTheDocument();
  expect(screen.getByText("<script>Lluvia</script>")).toBeInTheDocument();
});

it("does not infer access to organizer reasons from a voluntarily cancelled reservation", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  vi.mocked(reservationsService.history).mockResolvedValue({ items: [cancelledReservation], total: 1, page: 1, pageSize: 3, hasMore: false, matchCancellation: null });
  open({ ...match, status: "CANCELLED" });
  expect(await screen.findByText("Cancelaste tu reserva")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Partido cancelado por el organizador" })).not.toBeInTheDocument();
});

it("keeps cancellation context visible when a history page has no items", async () => {
  vi.spyOn(reservationsService, "mine").mockResolvedValue(null);
  vi.mocked(reservationsService.history).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 3, hasMore: false, matchCancellation: { cancelledAt: "2098-01-02", reason: "Cancha cerrada" } });
  open({ ...match, status: "CANCELLED" });
  expect(await screen.findByText("Cancha cerrada")).toBeInTheDocument();
});
