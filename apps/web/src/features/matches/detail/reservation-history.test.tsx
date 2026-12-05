import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { ReservationHistory } from "./reservation-history";
import { reservationsService, type ReservationHistory as HistoryPage, type ReservationHistoryItem } from "./reservations-service";

const item: ReservationHistoryItem = { id: "reservation", matchId: "match", status: "CONFIRMED", places: 2, originalPlaces: 2, version: 1, createdAt: "2098-01-01T15:30:00Z", cancelledAt: null, cancellationSource: null, cancellationReason: null };
function open(items: ReservationHistoryItem[], extra: Partial<HistoryPage> = {}) {
  vi.spyOn(reservationsService, "history").mockResolvedValue({ items, total: items.length, page: 1, pageSize: 3, hasMore: false, matchCancellation: null, ...extra });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><ReservationHistory userId="player" matchId="match" /></QueryClientProvider>);
}
afterEach(() => vi.restoreAllMocks());

it("keeps empty history private and omits navigation", async () => {
  open([]);
  expect(await screen.findByText("Todavía no tenés reservas en este partido.")).toBeInTheDocument();
  expect(screen.getByText("Sólo vos podés consultar tus reservas y sus motivos de cancelación.")).toBeInTheDocument();
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
});

it("retains single-page quantities, time and disabled navigation", async () => {
  open([item]);
  const row = await screen.findByRole("listitem");
  expect(within(row).getByText("Confirmada")).toBeInTheDocument();
  expect(within(row).getByText("2 lugares")).toBeInTheDocument();
  expect(row.querySelector("time")).toHaveAttribute("dateTime", item.createdAt);
  expect(screen.getByText("Página 1 de 1")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Página anterior" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Página siguiente" })).toBeDisabled();
});

it("preserves every status and reason and loads movements only on demand", async () => {
  const cancellations = vi.spyOn(reservationsService, "cancellations").mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 3, hasMore: false });
  open([item, { ...item, id: "voluntary", status: "CANCELLED", places: 1, cancellationSource: "USER", cancelledAt: "2098-01-02T15:30:00Z", cancellationReason: "<script>private</script>" }, { ...item, id: "organizer", status: "CANCELLED", cancellationSource: "ORGANIZER" }]);
  expect(await screen.findByText("Cancelaste tu reserva")).toBeInTheDocument();
  expect(screen.getByText("Cancelada por el organizador")).toBeInTheDocument();
  expect(screen.getByText("1 lugar")).toBeInTheDocument();
  expect(screen.getByText("<script>private</script>")).toBeInTheDocument();
  expect(document.querySelector("script")).toBeNull();
  expect(cancellations).not.toHaveBeenCalled();
  const action = within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "Ver bajas" });
  expect(action).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(action);
  expect(await screen.findByText("Esta reserva no tiene bajas registradas.")).toBeInTheDocument();
  expect(action).toHaveAttribute("aria-expanded", "true");
  expect(cancellations).toHaveBeenCalledExactlyOnceWith("match", "reservation", 1);
  fireEvent.click(screen.getByRole("button", { name: "Cerrar bajas" }));
  await waitFor(() => expect(action).toHaveFocus());
  expect(action).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("heading", { name: "Bajas de la reserva" })).not.toBeInTheDocument();
});

it("falls back to the current page when the total is unavailable", async () => {
  open([item], { total: Number.NaN });
  expect(await screen.findByText("Página 1", { exact: true })).toBeInTheDocument();
});
