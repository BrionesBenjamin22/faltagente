"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Clock3,
  Plus,
  TicketCheck,
  UsersRound,
} from "lucide-react";
import { useSession } from "@/features/auth/session";
import { SessionLoading } from "@/features/auth/session-loading";
import { EmptyState } from "@/components/ui/empty-state";
import { ApiError, errorMessage } from "@/lib/http";
import { MyWaitlist } from "@/features/waitlist/waitlist-list";
import { MatchCard } from "../match-card";
import { MatchesLoading } from "../matches-loading";
import { matchesService } from "../service";
import type { MyMatchRole, OrganizedMatchFilter } from "../types";
import styles from "./my-matches.module.css";

const participation = [
  { value: "organizer", label: "Organizados", icon: CalendarCheck2 },
  { value: "player", label: "Reservados", icon: TicketCheck },
  { value: "waitlist", label: "En espera", icon: Clock3 },
] as const;

const filters: { value: OrganizedMatchFilter; label: string; icon: typeof CalendarDays }[] = [
  { value: "upcoming", label: "Próximos", icon: CalendarDays },
  { value: "past", label: "Pasados", icon: Clock3 },
  { value: "cancelled", label: "Cancelados", icon: CircleX },
];

const descriptions: Record<MyMatchRole | "waitlist", string> = {
  organizer: "Los encuentros que creaste y administrás.",
  player: "Tus inscripciones, lugares reservados e historial.",
  waitlist: "Seguí tus solicitudes y respondé a nuevas ofertas.",
};

export function MyMatchesScreen() {
  const session = useSession();
  const router = useRouter();
  const authenticated = !!session.session?.authenticated;

  useEffect(() => {
    if (!session.isPending && !session.isError && !authenticated) router.replace("/auth/login");
  }, [session.isPending, session.isError, authenticated, router]);

  if (session.isPending) return <SessionLoading />;
  if (session.isError) return <>
    <p className="error" role="alert">{errorMessage(session.error)}</p>
    <button type="button" className="button secondary" onClick={() => void session.refetch()}>Reintentar sesión</button>
  </>;
  if (!authenticated) return <p role="status">Ingresá para consultar tus partidos.</p>;

  return <MyMatchesList key={session.session?.user?.id} ownerId={session.session?.user?.id ?? ""} />;
}

function MyMatchesList({ ownerId }: { ownerId: string }) {
  const [role, setRole] = useState<MyMatchRole | "waitlist">("organizer");
  const [filter, setFilter] = useState<OrganizedMatchFilter>("upcoming");
  const [page, setPage] = useState(1);
  const session = useSession();
  const router = useRouter();

  const query = useQuery({
    queryKey: ["my-matches", ownerId, role, filter, page],
    queryFn: () => matchesService.mine(role === "waitlist" ? "player" : role, filter, page),
    enabled: role !== "waitlist",
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: (attempt, error) => !(error instanceof ApiError && error.status < 500) && attempt < 1,
  });

  useEffect(() => {
    if (query.error instanceof ApiError && query.error.status === 401) {
      void session.synchronize();
      router.replace("/auth/login");
    }
  }, [query.error, router, session]);

  const isWaitlist = role === "waitlist";
  const resultTitle = role === "organizer" ? "Tus partidos organizados" : "Tus reservas";
  const resultCount = !isWaitlist && query.isSuccess ? query.data.total : null;

  return <div className={styles.page} data-my-matches>
    <header className={styles.hero}>
      <div className={styles.heroCopy}>
        <div className={styles.eyebrow}><span className={styles.pulse} aria-hidden="true" /> TU ESPACIO DE JUEGO</div>
        <h1 className={styles.title}>Mis partidos</h1>
        <p className={styles.subtitle}>Todo lo que organizás y jugás, en un mismo lugar.</p>
      </div>
      <div className={styles.heroActions}>
        <Link href="/partidos/nuevo" className={styles.primaryAction}><Plus size={18} aria-hidden="true" /> Publicar partido</Link>
        <Link href="/partidos" className={styles.secondaryAction}><ArrowLeft size={17} aria-hidden="true" /> Explorar partidos</Link>
      </div>
      <div className={styles.heroArt} aria-hidden="true"><span className={styles.heroCircle} /><span className={styles.heroLine} /><span className={styles.heroDot} /></div>
    </header>

    <section className={styles.workspace} aria-label="Gestión de mis partidos">
      <div className={styles.participation} role="group" aria-label="Participación en mis partidos">
        {participation.map(item => {
          const Icon = item.icon;
          return <button
            key={item.value}
            type="button"
            className={styles.participationButton}
            aria-pressed={role === item.value}
            onClick={() => { setRole(item.value); setPage(1); }}
          ><Icon size={19} aria-hidden="true" /><span>{item.label}</span></button>;
        })}
      </div>

      <div className={styles.contentIntro}>
        <div>
          <p className={styles.kicker}>{isWaitlist ? "SOLICITUDES ACTIVAS" : "TU ACTIVIDAD"}</p>
          <h2 className={styles.sectionTitle}>{isWaitlist ? "Tus listas de espera" : resultTitle}</h2>
          <p className={styles.sectionDescription}>{descriptions[role]}</p>
        </div>
        {resultCount !== null ? <span className={styles.counter} aria-live="polite"><UsersRound size={16} aria-hidden="true" /> {resultCount} {resultCount === 1 ? "partido" : "partidos"}</span> : null}
      </div>

      {isWaitlist ? <div className={styles.waitlistPanel}><MyWaitlist userId={ownerId} /></div> : <>
        <div className={styles.filterBar} role="group" aria-label="Estado de mis partidos">
          {filters.map(item => {
            const Icon = item.icon;
            return <button
              key={item.value}
              type="button"
              className={styles.filterButton}
              aria-pressed={filter === item.value}
              onClick={() => { setFilter(item.value); setPage(1); }}
            ><Icon size={16} aria-hidden="true" />{item.label}</button>;
          })}
        </div>

        {query.isPending ? <MatchesLoading /> : query.isError ? <div className={styles.messagePanel}>
          <p className="error" role="alert">{errorMessage(query.error)}</p>
          <button type="button" className="button secondary" onClick={() => void query.refetch()}>Reintentar mis partidos</button>
        </div> : query.data.items.length === 0 ? <div className={styles.emptyWrap}>
          <EmptyState
            title={filter === "upcoming" ? "Todavía no tenés partidos próximos" : filter === "past" ? "Todavía no tenés partidos pasados" : "No tenés partidos cancelados"}
            description={role === "organizer" ? "Acá se muestran los partidos que organizás." : filter === "cancelled" ? "Acá se muestran tus bajas y los partidos cancelados por su organizador." : "Acá se muestran los partidos donde tenés una reserva confirmada."}
            action={<Link href={role === "organizer" ? "/partidos/nuevo" : "/partidos"} className="button secondary">{role === "organizer" ? "Publicar partido" : "Buscar partidos"}</Link>}
          />
        </div> : <>
          <div className={`match-grid ${styles.matchesGrid}`}>
            {query.data.items.map(match => <div className={styles.matchItem} key={match.id}>
              <MatchCard match={match} />
              {role === "player" && match.reservation ? <p className={styles.reservationNotice} data-cancelled={match.reservation.status === "CANCELLED"}>
                {match.reservation.status === "CONFIRMED" ? "Reserva confirmada" : (match.reservation.cancellationSource === "MATCH" || match.reservation.cancellationSource === "ORGANIZER") ? "Cancelada por el organizador" : "Cancelaste tu reserva"}. {match.reservation.places} {match.reservation.places === 1 ? "lugar" : "lugares"}.
              </p> : null}
            </div>)}
          </div>
          <nav className={styles.pagination} aria-label="Páginas de mis partidos">
            <button type="button" className={styles.pageButton} disabled={page === 1} onClick={() => setPage(current => current - 1)}><ChevronLeft size={16} aria-hidden="true" /> Anterior</button>
            <span className={styles.pageCount}>Página {page}</span>
            <button type="button" className={styles.pageButton} disabled={!query.data.hasMore} onClick={() => setPage(current => current + 1)}>Siguiente <ChevronRight size={16} aria-hidden="true" /></button>
          </nav>
        </>}
      </>}

      <div className={styles.bottomLink}><Link href="/partidos">Descubrí nuevos encuentros <ArrowRight size={16} aria-hidden="true" /></Link></div>
    </section>
  </div>;
}
