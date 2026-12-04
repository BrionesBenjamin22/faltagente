import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/http";
import styles from "./match-detail.module.css";

const messages: Record<string, string> = {
  MATCH_FULL: "Ya no quedan suficientes lugares. Revisá la disponibilidad e intentá nuevamente.",
  MATCH_UNAVAILABLE: "Este partido ya no admite inscripciones. Volvé a partidos para elegir otro encuentro.",
  OWN_MATCH: "Organizás este partido y tu lugar ya está incluido. No podés reservar lugares en él.",
  DAILY_PARTICIPATION_CONFLICT: "Ya tenés una participación confirmada para esta fecha, como jugador u organizador. Revisá Mis partidos antes de reservar otro encuentro.",
  RESERVATION_ALREADY_EXISTS: "Ya tenés una inscripción en este partido. Recargá el detalle para consultar tu reserva.",
  RESERVATION_INCONSISTENT: "La información de las reservas de este partido no coincide. Por eso no podemos completar el cambio. Recargá el detalle; si el problema continúa, solicitá una revisión de la reserva.",
  RESERVATION_VERSION_CONFLICT: "La reserva cambió desde que la abriste. Recargá la reserva y revisá la cantidad antes de confirmar nuevamente.",
  RESERVATION_NOT_CANCELLABLE: "La reserva sólo puede cancelarse antes de que comience un partido vigente. Revisá la fecha y el estado del encuentro.",
};

export function reservationErrorMessage(error: unknown): string {
  return error instanceof ApiError && error.status < 500 && messages[error.code]
    ? `Lo sentimos! ${messages[error.code]}`
    : errorMessage(error);
}

export function ReservationError({ error }: { error: unknown }) {
  return <div className={styles.reservationError} role="alert">
    <AlertCircle aria-hidden="true" />
    <div><p>{reservationErrorMessage(error)}</p>
      {error instanceof ApiError && error.code === "DAILY_PARTICIPATION_CONFLICT" ? <Link href="/mis-partidos">Ver mis partidos</Link> : null}
    </div>
  </div>;
}
