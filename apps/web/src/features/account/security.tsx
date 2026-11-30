"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { AlertCircle, ArrowRight, KeyRound, LockKeyhole, ShieldCheck } from "lucide-react";
import { useSession } from "@/features/auth/session";
import { passwordSchema } from "@/features/auth/validation";
import { accountService } from "./service";
import { errorMessage } from "@/lib/http";
import styles from "./account.module.css";

const schema = z.object({
  currentPassword: passwordSchema,
  newPassword: passwordSchema,
  confirmation: z.string(),
}).refine(values => values.newPassword === values.confirmation, { path: ["confirmation"], message: "Las contraseñas no coinciden." });
type PasswordInput = z.infer<typeof schema>;
const passwordFields: { name: keyof PasswordInput; label: string; autocomplete: "current-password" | "new-password" }[] = [
  { name: "currentPassword", label: "Contraseña actual", autocomplete: "current-password" },
  { name: "newPassword", label: "Nueva contraseña", autocomplete: "new-password" },
  { name: "confirmation", label: "Confirmar nueva contraseña", autocomplete: "new-password" },
];

export function Security() {
  const session = useSession();
  const router = useRouter();
  const [error, setErrorMessage] = useState("");
  const { register, handleSubmit, setError, reset, formState: { errors, isSubmitting } } = useForm<PasswordInput>();

  async function submit(values: PasswordInput) {
    setErrorMessage("");
    const result = schema.safeParse(values);
    if (!result.success) {
      result.error.issues.forEach(issue => setError(issue.path[0] as keyof PasswordInput, { message: issue.message }));
      return;
    }
    try {
      await accountService.changePassword({ currentPassword: result.data.currentPassword, newPassword: result.data.newPassword });
      reset();
      await session.clearRevokedSession();
      router.replace("/auth/login?success=password-changed");
    } catch (submitError) {
      setErrorMessage(errorMessage(submitError));
    }
  }

  return (
    <div className={styles.contentGrid}>
      <section className={styles.card} aria-labelledby="security-title">
        <div className={styles.sectionHeading}>
          <span className={styles.sectionTag}><ShieldCheck size={15} aria-hidden="true" /> SEGURIDAD DE TU CUENTA</span>
          <h2 id="security-title">Seguridad</h2>
          <p>Protegé el acceso a tu cuenta para seguir organizando y jugando sin preocupaciones.</p>
        </div>
        <div className={styles.subsectionTitle}><KeyRound size={19} aria-hidden="true" /><h3>Cambiar contraseña</h3></div>
        {session.session?.user?.hasLocalPassword === false ? (
          <div className={styles.infoBox}><LockKeyhole size={20} aria-hidden="true" /><p>Esta cuenta no tiene una contraseña local. Usá tu método habitual de ingreso.</p></div>
        ) : (
          <>
            <p className={styles.hint}>Al cambiarla se cerrarán todas tus sesiones. Después tendrás que ingresar nuevamente.</p>
            <form className={styles.form} onSubmit={handleSubmit(submit)} noValidate>
              {passwordFields.map(({ name, label, autocomplete }) => (
                <div className={styles.field} key={name}>
                  <label htmlFor={name}>{label}</label>
                  <div className={styles.inputWithIcon}>
                    <LockKeyhole size={18} aria-hidden="true" />
                    <input id={name} type="password" autoComplete={autocomplete} {...register(name)} aria-invalid={!!errors[name]} aria-describedby={errors[name] ? `${name}-error` : undefined} />
                  </div>
                  {errors[name] ? <p className="error" id={`${name}-error`}>{errors[name]?.message}</p> : null}
                </div>
              ))}
              <p className={styles.hint}>Entre 8 y 128 caracteres.</p>
              {error ? <p className={styles.errorFeedback} role="alert">{error}</p> : null}
              <div className={styles.formFooter}>
                <span><ShieldCheck size={17} aria-hidden="true" /> Protegé tu acceso.</span>
                <button className={styles.primaryButton} disabled={isSubmitting} type="submit">
                  <KeyRound size={17} aria-hidden="true" /> {isSubmitting ? "Guardando…" : "Cambiar contraseña"}
                </button>
              </div>
            </form>
          </>
        )}
        <Link href="/auth/forgot-password" className={styles.recoveryLink}>Olvidé mi contraseña <ArrowRight size={16} aria-hidden="true" /></Link>
      </section>
      <aside className={styles.aside}>
        <div className={styles.statusCard}>
          <div className={styles.statusIcon}><AlertCircle size={24} aria-hidden="true" /></div>
          <span className={styles.sectionTag}>UN CONSEJO</span>
          <h3>Tu cuenta es tuya.</h3>
          <p>Elegí una contraseña única y no compartas tus datos de acceso con otras personas.</p>
        </div>
      </aside>
    </div>
  );
}
