"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm, Controller } from "react-hook-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ArrowRight, Check, CircleCheck, LockKeyhole, Mail, MapPin, Save, ShieldCheck, UserRound } from "lucide-react";
import type { User } from "@/features/auth/types";
import { useSession } from "@/features/auth/session";
import { LocationCombobox } from "@/features/locations/location-combobox";
import { errorMessage } from "@/lib/http";
import { accountService } from "./service";
import { ProfileLoading } from "./profile-loading";
import styles from "./account.module.css";

const profileSchema = z.object({
  name: z.string().trim().min(2, "Ingrese al menos 2 caracteres.").max(100, "Utilice hasta 100 caracteres."),
  primaryLocationId: z.string().uuid("Seleccione su localidad."),
});
type ProfileInput = { name: string; primaryLocationId: string };

export function Profile() {
  const session = useSession();
  const query = useQuery({
    queryKey: ["profile", session.session?.user?.id],
    queryFn: accountService.profile,
    enabled: !!session.session?.authenticated,
  });
  if (query.isPending) return <ProfileLoading />;
  if (query.isError) return <div className={styles.card}>
    <p className="error" role="alert">{errorMessage(query.error)}</p>
    <button type="button" className="button" onClick={() => void query.refetch()}>Reintentar</button>
  </div>;
  return <ProfileForm key={query.data.id} user={query.data} />;
}

function ProfileForm({ user }: { user: User }) {
  const session = useSession();
  const client = useQueryClient();
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState(false);
  const { register, control, handleSubmit, setError, reset, formState: { errors, isSubmitting } } = useForm<ProfileInput>({
    defaultValues: { name: user.name, primaryLocationId: user.primaryLocation?.id ?? "" },
  });

  async function submit(values: ProfileInput) {
    setFeedback("");
    setFailed(false);
    const result = profileSchema.safeParse(values);
    if (!result.success) {
      result.error.issues.forEach(issue => setError(issue.path[0] as keyof ProfileInput, { message: issue.message }));
      return;
    }
    const input: { name?: string; primaryLocationId?: string } = {};
    if (result.data.name !== user.name) input.name = result.data.name;
    if (result.data.primaryLocationId !== user.primaryLocation?.id) input.primaryLocationId = result.data.primaryLocationId;
    if (Object.keys(input).length === 0) {
      setFeedback("No hay cambios para guardar.");
      return;
    }
    try {
      const updated = await accountService.updateProfile(input);
      reset({ name: updated.name, primaryLocationId: updated.primaryLocation?.id ?? "" });
      await session.synchronize();
      setFeedback("Perfil actualizado correctamente.");
      client.setQueryData(["profile", user.id], updated);
    } catch (error) {
      setFailed(true);
      setFeedback(errorMessage(error));
    }
  }

  return (
    <div className={styles.contentGrid}>
      <section className={styles.card} aria-labelledby="profile-title">
        <div className={styles.sectionHeading}>
          <span className={styles.sectionTag}><UserRound size={15} aria-hidden="true" /> INFORMACIÓN PERSONAL</span>
          <h2 id="profile-title">Mi perfil</h2>
          <p>Mantené tus datos al día para encontrar encuentros cerca tuyo.</p>
        </div>
        <form className={styles.form} onSubmit={handleSubmit(submit)} noValidate>
          <div className={styles.field}>
            <label htmlFor="profile-name">Nombre</label>
            <div className={styles.inputWithIcon}>
              <UserRound size={18} aria-hidden="true" />
              <input id="profile-name" autoComplete="name" {...register("name")} aria-invalid={!!errors.name} aria-describedby={errors.name ? "profile-name-error" : undefined} />
            </div>
            {errors.name ? <p className="error" id="profile-name-error">{errors.name.message}</p> : null}
          </div>
          <div className={styles.field}>
            <label htmlFor="profile-email">Email</label>
            <div className={styles.inputWithIcon}>
              <Mail size={18} aria-hidden="true" />
              <input id="profile-email" type="email" value={user.email} readOnly aria-describedby="email-readonly" />
              <LockKeyhole className={styles.trailingIcon} size={16} aria-hidden="true" />
            </div>
            <p id="email-readonly" className={styles.hint}>Tu email no se modifica desde esta pantalla.</p>
          </div>
          <div className={styles.field}>
            <Controller name="primaryLocationId" control={control} render={({ field }) => (
              <LocationCombobox id="profile-location" label="Localidad principal" value={field.value} onChange={field.onChange} invalid={!!errors.primaryLocationId} describedBy={errors.primaryLocationId ? "profile-location-error" : undefined} disabled={isSubmitting} />
            )} />
            {errors.primaryLocationId ? <p id="profile-location-error" className="error">{errors.primaryLocationId.message}</p> : null}
            <p className={styles.hint}>La usamos para mostrarte primero los partidos de tu zona. Después podés explorar otras localidades.</p>
          </div>
          {feedback ? <p className={failed ? styles.errorFeedback : styles.successFeedback} role={failed ? "alert" : "status"}>{failed ? null : <CircleCheck size={18} aria-hidden="true" />}{feedback}</p> : null}
          <div className={styles.formFooter}>
            <span><ShieldCheck size={17} aria-hidden="true" /> Tus datos se guardan de forma segura.</span>
            <button type="submit" className={styles.primaryButton} disabled={isSubmitting}>
              <Save size={17} aria-hidden="true" /> {isSubmitting ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        </form>
      </section>

      <aside className={styles.aside} aria-label="Resumen de tu cuenta">
        <div className={styles.statusCard}>
          <div className={styles.statusIcon}><ShieldCheck size={24} aria-hidden="true" /></div>
          <span className={styles.sectionTag}>ESTADO DE TU CUENTA</span>
          <h3>Todo listo para jugar.</h3>
          <p>Tu perfil conecta tus datos con los partidos y reservas de Falta Gente.</p>
          <div className={styles.statusRow}>
            <span><Mail size={17} aria-hidden="true" /> Correo electrónico</span>
            <strong className={user.emailVerified ? styles.verified : styles.pending}>
              {user.emailVerified ? <><Check size={14} aria-hidden="true" /> Verificado</> : "Sin verificar"}
            </strong>
          </div>
          <div className={styles.statusRow}>
            <span><MapPin size={17} aria-hidden="true" /> Tu localidad</span>
            <strong>{user.primaryLocation?.name ?? "Sin definir"}</strong>
          </div>
        </div>
        <Link className={styles.quickLink} href="/account/security">
          <span className={styles.quickIcon}><LockKeyhole size={19} aria-hidden="true" /></span>
          <span><strong>Protegé tu cuenta</strong><small>Contraseña y acceso seguro</small></span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <Link className={styles.quickLink} href="/partidos">
          <span className={styles.quickIcon}><MapPin size={19} aria-hidden="true" /></span>
          <span><strong>Explorar partidos</strong><small>Encontrá tu próximo encuentro</small></span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      </aside>
    </div>
  );
}
