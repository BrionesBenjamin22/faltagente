"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, CircleUserRound, MapPin, Palette, ShieldCheck, UserRound } from "lucide-react";
import { useSession } from "@/features/auth/session";
import { errorMessage } from "@/lib/http";
import { SessionLoading } from "@/features/auth/session-loading";
import styles from "./account.module.css";

const sections = [
  { href: "/account/profile", label: "Mi perfil", Icon: UserRound },
  { href: "/account/security", label: "Seguridad", Icon: ShieldCheck },
  { href: "/account/appearance", label: "Apariencia", Icon: Palette },
] as const;

export function AccountLayout({ children }: { children: ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!session.isPending && !session.isError && !session.session?.authenticated) {
      router.replace("/auth/login");
    }
  }, [session.isPending, session.isError, session.session?.authenticated, router]);

  if (session.isPending) return <SessionLoading />;
  if (session.isError) return <>
    <p className="error" role="alert">{errorMessage(session.error)}</p>
    <button type="button" className="button" onClick={() => void session.refetch()}>Reintentar</button>
  </>;
  if (!session.session?.authenticated) return <p role="status">Ingresá para acceder a tu cuenta.</p>;

  const user = session.session.user;
  const initials = user?.name.trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0).toLocaleUpperCase("es-AR")).join("") || "FG";

  return (
    <div className={styles.page} data-account-settings>
      <div className={styles.breadcrumb}>
        <Link href="/partidos" title="Volver a partidos"><ArrowLeft size={16} aria-hidden="true" /> Volver</Link>
        <span aria-hidden="true">/</span>
        <span>Mi cuenta</span>
      </div>

      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}><CircleUserRound size={16} aria-hidden="true" /> TU ESPACIO EN FALTA GENTE</span>
          <h1>Tu cuenta.<br /><span>A tu manera.</span></h1>
          <p>Actualizá tus datos, protegé tu acceso y elegí cómo querés ver la cancha.</p>
        </div>
        <div className={styles.identity}>
          <div className={styles.avatar} aria-hidden="true">{initials}</div>
          <div className={styles.identityText}>
            <strong>{user?.name || "Tu perfil"}</strong>
            <span>{user?.email || "Tu cuenta"}</span>
            {user?.primaryLocation?.name ? <small><MapPin size={13} aria-hidden="true" /> {user.primaryLocation.name}</small> : null}
          </div>
        </div>
      </header>

      <div className={styles.layout}>
        <nav className={styles.navigation} aria-label="Ajustes de cuenta">
          {sections.map(({ href, label, Icon }) => (
            <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} className={styles.navLink}>
              <Icon size={18} aria-hidden="true" /><span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className={styles.content}>{children}</div>
      </div>
    </div>
  );
}
