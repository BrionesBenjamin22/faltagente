"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, ChevronDown, ChevronUp, CircleX, Info } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/features/auth/session";
import { ApiError, errorMessage } from "@/lib/http";
import { reservationsService } from "./reservations-service";
import type { Reservation } from "./reservations-service";
import { reservationKey, useCreateReservation, useReservationHistory, useUpdateReservationPlaces } from "./use-reservations";
import { CancelReservation } from "./cancel-reservation";
import { ReservationHistory } from "./reservation-history";
import { OrganizerReservations } from "./organizer-reservations";
import { WaitlistPanel } from "@/features/waitlist/waitlist-panel";
import type { MatchDetail } from "../types";
import { MAX_RESERVATION_PLACES } from "../reservation-limits";
import { retainedPlacesSchema } from "./reservation-validation";
import { ReservationError, reservationErrorMessage } from "./reservation-error";
import styles from "./match-detail.module.css";
export function ReservationPanel({ match, showHistory = true }: { match: MatchDetail; showHistory?: boolean }) {
  const { session, isPending, isError, synchronize } = useSession();
  const userId = session?.authenticated ? session.user?.id : undefined;
  return <section className={styles.reservation} aria-label="Inscripción al partido">
    {isPending ? <p role="status">Consultando sesión…</p> : isError ? <>
      <p role="alert">No pudimos consultar tu sesión.</p>
      <button className="button secondary" onClick={() => void synchronize()}>Reintentar</button>
    </> : userId ? <UserReservation key={`${userId}:${match.id}`} match={match} userId={userId} showHistory={showHistory} /> : <>
      <p>Ingresá para reservar uno o varios lugares.</p>
      <Link className="button" href="/auth/login">Ingresar para inscribirme</Link>
    </>}
  </section>;
}
function UserReservation({ match, userId, showHistory }: { match: MatchDetail; userId: string; showHistory: boolean }) {
  const [cancelled, setCancelled] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const delay = Date.parse(match.startsAt) - Date.now(); if (delay <= 0) return; const timer = setTimeout(() => setNow(Date.now()), Math.min(delay + 1, 2_147_483_647)); return () => clearTimeout(timer); }, [match.startsAt, now]);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (cancelled) result.current?.focus(); }, [cancelled]);
  return <>
    {cancelled ? <p className="notice" role="status" ref={result} tabIndex={-1}>Reserva cancelada correctamente</p> : null}
    <ReservationControls match={match} userId={userId} onCancelled={() => { setCancelled(true); setHistoryVersion(current => current + 1); }} onBooked={() => { setCancelled(false); setHistoryVersion(current => current + 1); }} />
    {showHistory ? <ReservationHistory key={historyVersion} userId={userId} matchId={match.id} /> : null}
    {match.organizer.id === userId ? <OrganizerReservations userId={userId} matchId={match.id} canCancel={match.status !== "CANCELLED" && Date.parse(match.startsAt) > now} /> : null}
  </>;
}
function ReservationControls({ match, userId, onCancelled, onBooked }: { match: MatchDetail; userId: string; onCancelled: () => void; onBooked: () => void }) {
  const key = reservationKey(userId, match.id);
  const [cancelling, setCancelling] = useState(false);
  const [reviewingVersion, setReviewingVersion] = useState<number | null>(null);
  const [quantityFeedback, setQuantityFeedback] = useState("");
  const quantityResult = useRef<HTMLParagraphElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => { if (!cancelling && restoreFocus.current) { cancelButton.current?.focus(); restoreFocus.current = false; } }, [cancelling]);
  const [places, setPlaces] = useState(1);
  const [pendingPlaces, setPendingPlaces] = useState<{ version: number; places: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const delay = Date.parse(match.startsAt) - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(delay + 1, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [match.startsAt, now]);
  const mine = useQuery({ queryKey: key, queryFn: () => reservationsService.mine(match.id), retry: false, staleTime: 0 });
  const booking = useCreateReservation(userId, match.id, match.organizer.id);
  const reservationIsActive = match.status !== "CANCELLED" && Date.parse(match.startsAt) > now;
  useEffect(() => { if (quantityFeedback) quantityResult.current?.focus(); }, [quantityFeedback]);
  if (mine.isPending) return <p role="status">Consultando inscripción…</p>;
  if (mine.isError) return <><p role="alert">{errorMessage(mine.error)}</p><button className="button secondary" disabled={mine.isFetching} onClick={() => void mine.refetch()}>Reintentar</button></>;
  if (mine.data) {
    const isActive = reservationIsActive;
    const draftPlaces = pendingPlaces?.version === mine.data.version ? pendingPlaces.places : null;
    const selectedPlaces = draftPlaces === null ? mine.data.places : Math.min(mine.data.places, Math.max(1, draftPlaces));
    const isReviewing = reviewingVersion === mine.data.version && draftPlaces !== null && selectedPlaces < mine.data.places;
    return <>
      <div className={styles.ownReservation}>
        <div role="status" className={styles.confirmedStatus}>
          <span className={styles.confirmedHeading}><CheckCircle2 aria-hidden="true" /><strong>Inscripción confirmada</strong></span>
          <div className={styles.confirmedDetails}><div><strong>Lugares reservados</strong><span>Titular: Vos</span></div>{isReviewing ? <output className={styles.quantityValue} aria-label={`${mine.data.places} ${mine.data.places === 1 ? "lugar reservado" : "lugares reservados"}`}>{mine.data.places}</output> : <QuantityStepper id="reduce-own-reservation" value={selectedPlaces} min={1} max={mine.data.places} disabled={!isActive || cancelling || isReviewing || booking.isPending} onChange={value => setPendingPlaces({ version: mine.data!.version, places: value })} label="Lugares reservados" increaseLabel="Aumentar lugares reservados" decreaseLabel="Reducir lugares reservados" />}</div>
          {!isReviewing && isActive && selectedPlaces !== mine.data.places ? <button type="button" id="modify-own-reservation" className={`button ${styles.modifyReservationButton}`} disabled={cancelling} onClick={() => setReviewingVersion(mine.data!.version)}>Modificar reserva</button> : null}
        </div>
        {isReviewing && isActive ? <OwnReservationChange reservation={mine.data} places={selectedPlaces} userId={userId} organizerId={match.organizer.id} onReload={async () => { const result = await mine.refetch(); if (result.isError) throw result.error; setPendingPlaces(result.data && selectedPlaces < result.data.places ? { version: result.data.version, places: selectedPlaces } : null); }} onCancel={() => { setPendingPlaces(null); setReviewingVersion(null); requestAnimationFrame(() => document.getElementById("reduce-own-reservation")?.focus()); }} onClose={() => { setReviewingVersion(null); requestAnimationFrame(() => document.getElementById("reduce-own-reservation")?.focus()); }} onSuccess={message => { setReviewingVersion(null); setPendingPlaces(null); setQuantityFeedback(message); }} /> : null}
        {!isReviewing && quantityFeedback ? <p className={styles.reservationSuccess} role="status" ref={quantityResult} tabIndex={-1}><CheckCircle2 aria-hidden="true" />{quantityFeedback}</p> : null}
      </div>
      {isActive && !isReviewing ? <>
        <button type="button" id="cancel-own-reservation" className={`button secondary ${styles.cancelButton}`} ref={cancelButton} disabled={cancelling} onClick={() => setCancelling(true)}><CircleX aria-hidden="true" />Cancelar toda la reserva</button>
        {cancelling ? <CancelReservation key={mine.data.id} reservation={mine.data} userId={userId} organizerId={match.organizer.id} onClose={() => { restoreFocus.current = true; setCancelling(false); }} onCancelled={() => { setCancelling(false); onCancelled(); }} /> : null}
      </> : null}
    </>;
  }
  if (match.organizer.id === userId) return <p>Organizás este partido. No podés reservar lugares en él.</p>;
  if (match.status === "CANCELLED" || (match.status === "CLOSED" && match.availablePlaces > 0) || Date.parse(match.startsAt) <= now) return <p>Este partido ya no admite inscripciones.</p>;
  const maximum = Math.min(MAX_RESERVATION_PLACES, match.availablePlaces);
  const waitlist = <WaitlistPanel id={match.id} userId={userId} canJoin={match.availablePlaces === 0} maximum={Math.min(MAX_RESERVATION_PLACES, match.totalPlaces ?? MAX_RESERVATION_PLACES)} />;
  if (match.availablePlaces < 1) return waitlist;
  return <><form onSubmit={event => { event.preventDefault(); if (!booking.isPending && Number.isInteger(places) && places >= 1 && places <= maximum) {
    booking.mutate(places, { onSuccess: onBooked });
  } }}>
    <div className={styles.reservationControls}>
      <div className={styles.reservationQuantity}>
        <label htmlFor="reservation-places">Cantidad de lugares</label>
        <QuantityStepper id="reservation-places" value={places} min={1} max={maximum} disabled={booking.isPending} onChange={value => { setPlaces(value); booking.reset(); }} label="Cantidad de lugares" increaseLabel="Aumentar cantidad de lugares" decreaseLabel="Reducir cantidad de lugares" />
      </div>
      <button className={`button ${styles.reservationButton}`} type="submit" disabled={booking.isPending || !Number.isInteger(places) || places < 1 || places > maximum}>{booking.isPending ? "Confirmando…" : "Inscribirme"}</button>
    </div>
    <p className={`muted ${styles.reservationHint}`}>La confirmación es automática. Podés reservar para vos y tus acompañantes.</p>
    {booking.isError ? <ReservationError error={booking.error} /> : null}

  </form>{waitlist}</>;
}

function QuantityStepper({ id, value, min, max, disabled, onChange, label, increaseLabel, decreaseLabel }: { id: string; value: number; min: number; max: number; disabled: boolean; onChange: (value: number) => void; label: string; increaseLabel: string; decreaseLabel: string }) {
  function change(nextValue: number) {
    if (disabled) return;
    onChange(Math.min(max, Math.max(min, nextValue)));
  }
  function handleKeyDown(event: React.KeyboardEvent<HTMLOutputElement>) {
    if (disabled) return;
    if (event.key === "ArrowUp" && value < max) { event.preventDefault(); change(value + 1); }
    if (event.key === "ArrowDown" && value > min) { event.preventDefault(); change(value - 1); }
  }
  return <div className={styles.quantityStepper}>
    <output id={id} className={styles.quantityValue} role="spinbutton" tabIndex={disabled ? -1 : 0} aria-disabled={disabled} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={`${value} ${value === 1 ? "lugar" : "lugares"}`} aria-live="polite" onKeyDown={handleKeyDown}>{value}</output>
    <div className={styles.quantityButtons}>
      <button type="button" aria-label={increaseLabel} title={value >= max ? "No se puede aumentar más" : undefined} disabled={disabled || value >= max} onClick={() => change(value + 1)}><ChevronUp aria-hidden="true" /></button>
      <button type="button" aria-label={decreaseLabel} disabled={disabled || value <= min} onClick={() => change(value - 1)}><ChevronDown aria-hidden="true" /></button>
    </div>
  </div>;
}

function OwnReservationChange({ reservation, places, userId, organizerId, onReload, onClose, onCancel, onSuccess }: { reservation: Reservation; places: number; userId: string; organizerId: string; onReload: () => Promise<void>; onClose: () => void; onCancel: () => void; onSuccess: (message: string) => void }) {
  const mutation = useUpdateReservationPlaces(userId, reservation.matchId, organizerId, false);
  const session = useSession();
  const [feedback, setFeedback] = useState("");
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  useEffect(() => { heading.current?.focus(); }, []);
  async function confirm() {
    if (submitting.current || mutation.isPending) return;
    submitting.current = true;
    setFeedback("");
    try {
      const parsed = retainedPlacesSchema(reservation.places).safeParse(places);
      if (!parsed.success) { setFeedback(parsed.error.issues[0]?.message ?? "Revisá la cantidad de lugares."); return; }
      if (parsed.data === reservation.places) { onClose(); return; }
      await mutation.mutateAsync({ reservationId: reservation.id, expectedVersion: reservation.version, places: parsed.data });
      onSuccess("Lugares reducidos correctamente.");
    } catch (error) {
      setFeedback(reservationErrorMessage(error));
      setConflict(error instanceof ApiError && error.status === 409);
      if (error instanceof ApiError && error.status === 401) await session.synchronize();
    } finally { submitting.current = false; }
  }
  async function reload() {
    setReloading(true);
    try { await onReload(); onClose(); }
    catch (error) { setFeedback(errorMessage(error)); }
    finally { setReloading(false); }
  }
  const released = reservation.places - places;
  return <section className={`${styles.section} ${styles.ownReservationReview}`} aria-labelledby="own-reservation-change-heading">
    <h3 id="own-reservation-change-heading" ref={heading} tabIndex={-1}>Confirmá la modificación</h3>
    <div className={styles.reservationChangeSummary}>
      <dl><dt>Reserva actual</dt><dd><strong>{reservation.places}</strong><span>{reservation.places === 1 ? "lugar" : "lugares"}</span></dd></dl>
      <ArrowRight aria-hidden="true" />
      <dl className={styles.reservationChangeNew}><dt>Nueva reserva</dt><dd><strong>{places}</strong><span>{places === 1 ? "lugar" : "lugares"}</span></dd></dl>
    </div>
    <div className={styles.reservationChangeInfo}><Info aria-hidden="true" /><p>Se liberarán {released} {released === 1 ? "lugar" : "lugares"} y podrán asignarse a la lista de espera.</p></div>
    <p className={styles.reservationChangeHint}>La reserva conserva al menos el lugar del titular. Para dejarla en cero, cancelá toda la reserva.</p>
    {feedback ? <div className={styles.reservationError} role="alert"><AlertCircle aria-hidden="true" /><p>{feedback}</p></div> : null}
    {conflict ? <><p>La reserva cambió. Recargá y revisá sus lugares antes de continuar.</p><button type="button" className="button secondary" disabled={reloading} onClick={() => void reload()}>{reloading ? "Recargando…" : "Recargar reserva"}</button></> : <div className={styles.reservationChangeActions}><button type="button" className="button" disabled={mutation.isPending} onClick={() => void confirm()}>{mutation.isPending ? "Guardando…" : "Confirmar modificación"}</button><button type="button" className="button secondary" disabled={mutation.isPending} onClick={onCancel}>Cancelar</button></div>}
  </section>;
}

/** Private reservation history remains independent of public match information and is visible only to signed-in users. */
export function ReservationActivity({ matchId }: { matchId: string }) {
  const { session } = useSession();
  const userId = session?.authenticated ? session.user?.id : undefined;
  if (!userId) return null;
  return <UserReservationActivity key={`${userId}:${matchId}`} matchId={matchId} userId={userId} />;
}

function UserReservationActivity({
  matchId,
  userId,
}: {
  matchId: string;
  userId: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const history = useReservationHistory(userId, matchId, 1);

  const hasActivity = !!(
    history.data?.items.length ||
    history.data?.matchCancellation
  );

  useEffect(() => {
    if (hasActivity && detailsRef.current) {
      detailsRef.current.open = true;
    }
  }, [hasActivity]);

  return (
    <section
      className={styles.activity}
      aria-label="Tu actividad en este partido"
    >
      <details ref={detailsRef}>
        <summary>
          <span>
            <strong>Tu actividad en este partido</strong>
            <small>
              Reservas y movimientos anteriores · Solo para vos
            </small>
          </span>
          <ChevronDown aria-hidden="true" />
        </summary>

        <div className={styles.activityBody}>
          <ReservationHistory userId={userId} matchId={matchId} />
        </div>
      </details>
    </section>
  );
}
