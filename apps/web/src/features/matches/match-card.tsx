import Link from "next/link";
import { ArrowUpRight, CalendarDays, MapPin, UsersRound } from "lucide-react";
import { getSportVariant, SportCourt, SportIcon } from "./detail/sport-court";
import { matchDateFormat, matchPriceFormat } from "./format";
import type { Match } from "./types";
import styles from "./match-card.module.css";

export function MatchCard({ match }: { match: Match }) {
  const sport = getSportVariant(match.sport.slug);
  const available = match.status === "OPEN" && match.availablePlaces > 0;
  const state = match.status === "CANCELLED" ? "cancelled" : available ? "available" : "full";
  const stateLabel = match.status === "CANCELLED"
    ? "Cancelado"
    : available ? "Inscripciones abiertas" : match.status === "CLOSED" ? "Inscripciones cerradas" : "Completo";
  const cost = Number(match.pricePerPerson);

  return (
    <article className={`match ${styles.card}`} data-sport={match.sport.slug} data-status={state}>
      <div className={styles.artwork} aria-hidden="true">
        <div className={styles.sportLabel}>
          <span className={styles.sportIcon}><SportIcon sport={sport} /></span>
          <span>{match.sport.name}</span>
        </div>
        <SportCourt sport={sport} className={styles.court} aria-hidden="true" />
      </div>

      <div className={styles.content}>
        <div className={styles.topRow}>
          <span className={styles.dateRow}>
            <CalendarDays size={16} aria-hidden="true" />
            <time className={styles.date} dateTime={match.startsAt}>
              {matchDateFormat.format(new Date(match.startsAt))}
            </time>
          </span>
          <span className={styles.state} data-state={state}>
            <span className={styles.stateDot} aria-hidden="true" />
            {stateLabel}
          </span>
        </div>

        <h2 className={styles.venue}>{match.venueName}</h2>
        <p className={styles.meta}>
          {match.sport.name}{match.sportFormat ? ` · ${match.sportFormat.name}` : ""} · {match.location.name}
        </p>
        <p className={styles.address}>
          <MapPin size={16} aria-hidden="true" />
          <span>{match.address}</span>
        </p>
        {match.description ? <p className={styles.description}>{match.description}</p> : null}
      </div>

      <div className={styles.footer}>
        <div className={styles.priceBlock}>
          <span className={styles.priceCaption}>PRECIO POR PERSONA</span>
          <span className={styles.price}>{cost === 0 ? "Gratis" : matchPriceFormat.format(cost)}</span>
          <span className={styles.places} data-state={state}>
            <UsersRound size={16} aria-hidden="true" />
            {match.status === "CANCELLED" ? "Partido cancelado" : available
              ? `${match.availablePlaces} ${match.availablePlaces === 1 ? "lugar disponible" : "lugares disponibles"}`
              : "Partido completo"}
          </span>
        </div>
        <Link
          className={styles.link}
          href={`/partidos/${match.id}`}
          aria-label={`Ver partido en ${match.venueName}`}
        >
          Ver partido <ArrowUpRight size={18} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
