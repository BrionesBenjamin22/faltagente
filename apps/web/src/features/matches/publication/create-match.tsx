"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, MapPin, ShieldCheck, UsersRound } from "lucide-react";
import { getSportVariant, SportCourt, SportIcon } from "../detail/sport-court";
import { useSession } from "@/features/auth/session";
import { SessionLoading } from "@/features/auth/session-loading";
import { useLocations } from "@/features/locations/hooks";
import { useSports } from "@/features/sports/hooks";
import { ApiError, errorMessage } from "@/lib/http";
import { useCreateMatch } from "./use-create-match";
import { createMatchInput, createMatchSchema, type CreateMatchValues } from "./create-validation";
import styles from "./create-match.module.css";
import { MatchFormFields } from "./match-form-fields";

export function CreateMatchScreen() {
  const session = useSession();
  const router = useRouter();
  const authenticated = !!session.session?.authenticated;
  useEffect(() => {
    if (!session.isPending && !session.isError && !authenticated) router.replace("/auth/login");
  }, [session.isPending, session.isError, authenticated, router]);
  if (session.isPending) return <SessionLoading />;
  if (session.isError) return <><p className="error" role="alert">{errorMessage(session.error)}</p><button type="button" className="button secondary" onClick={() => void session.refetch()}>Reintentar sesión</button></>;
  if (!authenticated) return <p role="status">Ingresá para publicar un partido.</p>;
  return <CreateMatchForm key={session.session?.user?.id} />;
}

function CreateMatchForm() {
  const session = useSession();
  const router = useRouter();
  const sports = useSports();
  const locations = useLocations();
  const mutation = useCreateMatch();
  const [feedback, setFeedback] = useState("");
  const [published, setPublished] = useState(false);
  const form = useForm<CreateMatchValues>({
    defaultValues: { sportId: "", sportFormatId: "", locationId: session.session?.user?.primaryLocation?.id ?? "", date: "", time: "", placeName: "", address: "", pricePerPerson: "", totalPlaces: "", description: "" },
  });
  const { control, handleSubmit, setError, setFocus, formState: { isSubmitting } } = form;
  const preview = useWatch({ control });
  const sportId = preview.sportId ?? "";
  const selectedSport = sports.data?.find(sport => sport.id === sportId);
  const sport = getSportVariant(selectedSport?.slug ?? "");
  const locationName = locations.data?.find(location => location.id === preview.locationId)?.name;
  const venue = preview.placeName?.trim() || "Tu lugar de juego";
  const datePreview = preview.date && /^\d{4}-\d{2}-\d{2}$/.test(preview.date)
    ? preview.date.split("-").reverse().join("/") : "Fecha a confirmar";
  const amount = Number(preview.pricePerPerson);
  const pricePreview = preview.pricePerPerson?.trim() && Number.isFinite(amount) && amount >= 0
    ? amount === 0 ? "Gratis" : `$ ${amount.toLocaleString("es-AR", { maximumFractionDigits: 2 })}`
    : "A definir";
  const busy = isSubmitting || published;
  async function submit(values: CreateMatchValues) {
    if (published || mutation.isPending) return;
    setFeedback("");
    const parsed = createMatchSchema.safeParse(values);
    if (!parsed.success) {
      parsed.error.issues.forEach(issue => setError(issue.path[0] as keyof CreateMatchValues, { message: issue.message }));
      setFocus(parsed.error.issues[0].path[0] as keyof CreateMatchValues);
      return;
    }
    if (!sports.data?.some(sport => sport.id === parsed.data.sportId)) { setError("sportId", { message: "Seleccione un deporte disponible." }, { shouldFocus: true }); return; }
    if (parsed.data.sportFormatId && !selectedSport?.formats.some(format => format.id === parsed.data.sportFormatId)) { setError("sportFormatId", { message: "Seleccione un formato del deporte elegido." }, { shouldFocus: true }); return; }
    if (!locations.data?.some(location => location.id === parsed.data.locationId)) { setError("locationId", { message: "Seleccione una localidad disponible." }); return; }
    try {
      await mutation.mutateAsync(createMatchInput(parsed.data));
      setPublished(true);
      router.replace("/?success=match-created");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await session.synchronize();
        router.replace("/auth/login");
      }
      setFeedback(error instanceof ApiError && error.code === "PARTICIPATION_DATE_CONFLICT" ? "Lo sentimos! Ya tenés una participación confirmada en esa fecha. Elegí otro día para publicar." : errorMessage(error));
    }
  }
  return <div className={styles.page} data-publicar-partido>
    <nav className={styles.navigation} aria-label="Ruta de navegación">
      <Link href="/partidos"><ArrowLeft size={16} aria-hidden="true" /> Volver a partidos</Link>
      <span aria-hidden="true">/</span>
      <span>Publicar encuentro</span>
    </nav>

    <header className={styles.hero} data-sport={sport}>
      <div className={styles.heroContent}>
        <p className={styles.eyebrow}><SportIcon sport={sport} aria-hidden="true" /> ARMÁ EL PRÓXIMO ENCUENTRO</p>
        <h1>Publicá tu <span>partido.</span></h1>
        <p className={styles.heroDescription}>Vos ponés el lugar y el horario. Nosotros te ayudamos a encontrar los jugadores que faltan.</p>
        <div className={styles.heroPills} aria-label="Pasos del formulario">
          <span><Check size={14} aria-hidden="true" /> Deporte y fecha</span>
          <span><Check size={14} aria-hidden="true" /> Lugar</span>
          <span><Check size={14} aria-hidden="true" /> Cupos y precio</span>
        </div>
      </div>
      <div className={styles.heroArt} aria-hidden="true"><SportCourt sport={sport} aria-hidden="true" /></div>
    </header>

    <div className={styles.layout}>
      <form className={styles.form} onSubmit={handleSubmit(submit)} noValidate aria-busy={busy}>
        <div className={styles.formHeading}>
          <span className={styles.kicker}>DATOS DEL ENCUENTRO</span>
          <h2>Contanos los detalles.</h2>
          <p>Completá los campos para que otros jugadores encuentren tu partido.</p>
        </div>
        <div className={styles.formFields}><MatchFormFields form={form} busy={busy} /></div>
        {feedback ? <p role="alert" className={`error ${styles.feedback}`}>{feedback}</p> : null}
        {published ? <p role="status" className="notice">Partido publicado correctamente. Volviendo al inicio…</p> : null}
        <div className={styles.submitBar}>
          <div className={styles.submitNote}><ShieldCheck size={19} aria-hidden="true" /><span>Podrás gestionar tu partido desde <strong>Mis partidos</strong>.</span></div>
          <div className={styles.formActions}>
            <Link href="/partidos" className="button secondary">Volver</Link>
            <button className="button" type="submit" disabled={busy || !sports.data?.length || !locations.data?.length}>{busy ? "Publicando…" : "Publicar partido"}<ArrowRight size={17} aria-hidden="true" /></button>
          </div>
        </div>
      </form>

      <aside className={styles.side} aria-label="Vista previa de tu partido">
        <div className={styles.previewCard} data-sport={sport}>
          <div className={styles.previewHeading}><span className={styles.kicker}>ASÍ SE VERÁ TU PARTIDO</span><span className={styles.previewLive}>VISTA PREVIA</span></div>
          <div className={styles.previewPitch} aria-hidden="true"><SportCourt sport={sport} aria-hidden="true" /></div>
          <div className={styles.previewBody}>
            <div className={styles.previewSport}><SportIcon sport={sport} aria-hidden="true" />{selectedSport?.name || "Elegí un deporte"}</div>
            <strong className={styles.previewVenue}>{venue}</strong>
            <div className={styles.previewFacts}>
              <span><CalendarDays size={16} aria-hidden="true" />{datePreview}</span>
              <span><Clock3 size={16} aria-hidden="true" />{preview.time || "Hora a definir"}</span>
              <span><MapPin size={16} aria-hidden="true" />{locationName || "Elegí una localidad"}</span>
              <span><UsersRound size={16} aria-hidden="true" />{preview.totalPlaces || "—"} lugares</span>
            </div>
            <div className={styles.previewFooter}><span>PRECIO POR PERSONA</span><strong>{pricePreview}</strong></div>
          </div>
        </div>
        <p className={styles.sideFootnote}><ShieldCheck size={17} aria-hidden="true" /> Esta vista es orientativa. Los datos se publican cuando confirmás el formulario.</p>
      </aside>
    </div>
  </div>;
}
