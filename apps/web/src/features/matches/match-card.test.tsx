import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MatchCard } from "./match-card";
import type { Match, MatchSport, MatchSportFormat } from "./types";

const baseMatch = {
  id: "match-1",
  location: { id: "location-1", name: "Tolosa", type: "LOCALIDAD" },
  startsAt: "2026-11-01T22:00:00Z",
  venueName: "Club de encuentro",
  address: "Calle 1",
  pricePerPerson: "5000",
  availablePlaces: 2,
  status: "OPEN",
  description: null,
} satisfies Omit<Match, "sport" | "sportFormat">;

it.each<{ sport: MatchSport; sportFormat: MatchSportFormat | null; label: string }>([
  {
    sport: { id: "sport-football", name: "Fútbol", slug: "futbol" },
    sportFormat: { id: "format-football-5", name: "Fútbol 5", slug: "futbol-5" },
    label: "Fútbol · Fútbol 5 · Tolosa",
  },
  {
    sport: { id: "sport-padel", name: "Pádel", slug: "padel" },
    sportFormat: { id: "format-doubles", name: "Dobles", slug: "dobles" },
    label: "Pádel · Dobles · Tolosa",
  },
  {
    sport: { id: "sport-volleyball", name: "Vóley", slug: "voley" },
    sportFormat: null,
    label: "Vóley · Tolosa",
  },
])("shows $sport.name with its optional format from the API", ({ sport, sportFormat, label }) => {
  render(<MatchCard match={{ ...baseMatch, sport, sportFormat }} />);

  expect(screen.getByText(label, { exact: true })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: baseMatch.venueName })).toBeInTheDocument();
  expect(screen.getByText("2 lugares disponibles")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: `Ver partido en ${baseMatch.venueName}` })).toHaveAttribute("href", `/partidos/${baseMatch.id}`);
});


it("shows a sport-specific court without changing the public match link", () => {
  const match: Match = {
    ...baseMatch,
    sport: { id: "sport-basket", name: "Básquet", slug: "basquet" },
    sportFormat: { id: "format-five", name: "5x5", slug: "basquet-5" },
  };
  const { container } = render(<MatchCard match={match} />);

  expect(container.querySelector("article.match")).toHaveAttribute("data-sport", "basquet");
  expect(container.querySelector('svg[aria-label="Ilustración de cancha de básquet"]')).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ver partido en Club de encuentro" })).toHaveAttribute("href", "/partidos/match-1");
  expect(screen.getByText("Inscripciones abiertas")).toBeInTheDocument();
});

it("distinguishes full and cancelled matches", () => {
  const sport: MatchSport = { id: "sport-football", name: "Fútbol", slug: "futbol" };
  const complete = render(<MatchCard match={{ ...baseMatch, sport, sportFormat: null, availablePlaces: 0 }} />);
  expect(screen.getByText("Completo")).toBeInTheDocument();
  expect(screen.getByText("Partido completo")).toBeInTheDocument();
  complete.unmount();

  render(<MatchCard match={{ ...baseMatch, sport, sportFormat: null, status: "CANCELLED" }} />);
  expect(screen.getByText("Cancelado")).toBeInTheDocument();
  expect(screen.getByText("Partido cancelado")).toBeInTheDocument();
});
