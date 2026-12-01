"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { authService } from "./service";
import { emailSchema, passwordSchema } from "./validation";
import { errorMessage } from "@/lib/http";
import { useSession } from "./session";
import { useRouter } from "next/navigation";
import { ConfirmationSuccess } from "./confirmation-success";

export function EmailAction({ mode }: { mode: "forgot" | "reset" | "verify" }) {
  const token = useRef("");
  const linkVersion = useRef(0);
  const [feedback, setFeedback] = useState(""); const [failed, setFailed] = useState(false); const [done, setDone] = useState(false);
  const [verificationSucceeded, setVerificationSucceeded] = useState(false);
  const [resetSucceeded, setResetSucceeded] = useState(false);
  const [checkingSession, setCheckingSession] = useState(false);
  const [sessionCheckError, setSessionCheckError] = useState("");
  const verificationVersion = useRef<number | null>(null);
  const session = useSession();
  const router = useRouter();
  const { register, handleSubmit, setError, reset, formState: { errors, isSubmitting } } = useForm<{ email: string; password: string }>({ defaultValues: { email: "", password: "" } });
  useEffect(() => {
    if (mode === "forgot") return;
    function capture() {
      const captured = new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (!captured) return false;
      token.current = captured;
      linkVersion.current += 1;
      window.history.replaceState(window.history.state, "", window.location.pathname);
      return true;
    }
    function onHashChange() {
      if (capture()) { verificationVersion.current = null; reset({ email: "", password: "" }); setFeedback(""); setFailed(false); setDone(false); setVerificationSucceeded(false); setResetSucceeded(false); setCheckingSession(false); setSessionCheckError(""); }
    }
    capture();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [mode, reset]);
  const titles = { forgot: "Recuperá tu contraseña", reset: "Elegí una nueva contraseña", verify: "Verificá tu email" };
  async function submit(values: { email: string; password: string }) {
    const submittedVersion = linkVersion.current;
    const submittedToken = token.current;
    setFeedback(""); setFailed(false);
    if (mode !== "forgot" && !token.current) { setFailed(true); setFeedback("Falta el enlace de confirmación. Abra el enlace recibido por email."); return; }
    const field = mode === "forgot" ? "email" : "password";
    if (mode !== "verify") {
      const parsed = (mode === "forgot" ? emailSchema : passwordSchema).safeParse(values[field]);
      if (!parsed.success) { setError(field, { message: parsed.error.issues[0].message }); return; }
    }
    try {
      let message: string;
      if (mode === "forgot") { await authService.requestReset(values.email.trim()); message = "Si el email corresponde a una cuenta, recibirá un enlace para restablecer su contraseña."; }
      else if (mode === "reset") {
        await authService.reset(submittedToken, values.password);
        if (linkVersion.current !== submittedVersion) return;
        if (token.current === submittedToken) token.current = "";
        reset({ email: "", password: "" });
        setResetSucceeded(true);
        setDone(true);
        // Refresh the existing session state without delaying password confirmation.
        // Session query failures remain managed by the session provider.
        void session.synchronize().catch(() => {});
        return;
      }
      else {
        await authService.verify(submittedToken);
        if (linkVersion.current !== submittedVersion) return;
        if (token.current === submittedToken) token.current = "";
        verificationVersion.current = submittedVersion;
        setVerificationSucceeded(true);
        setDone(true);
        setFeedback("");
        setCheckingSession(true);
        setSessionCheckError("");
        void session.synchronize().catch(error => {
          if (linkVersion.current === submittedVersion) setSessionCheckError(errorMessage(error));
        }).finally(() => {
          if (linkVersion.current === submittedVersion) setCheckingSession(false);
        });
        return;
      }
      if (linkVersion.current !== submittedVersion) return;
      if (mode !== "forgot" && token.current === submittedToken) token.current = "";
      setFeedback(message);
      setDone(true);
    } catch (error) { if (linkVersion.current === submittedVersion) { setFailed(true); setFeedback(errorMessage(error)); } }
  }
  async function retrySessionCheck() {
    const submittedVersion = verificationVersion.current;
    if (submittedVersion === null || linkVersion.current !== submittedVersion) return;
    setCheckingSession(true);
    setSessionCheckError("");
    try {
      const result = await session.refetch();
      if (linkVersion.current !== submittedVersion) return;
      if (result.error) setSessionCheckError(errorMessage(result.error));
    } catch (error) {
      if (linkVersion.current === submittedVersion) setSessionCheckError(errorMessage(error));
    } finally {
      if (linkVersion.current === submittedVersion) setCheckingSession(false);
    }
  }
  if (mode === "reset" && resetSucceeded) {
    return <ConfirmationSuccess
      title="¡Contraseña actualizada!"
      description="Tu contraseña se actualizó correctamente. Ya podés ingresar con tu nueva contraseña"
      information="Te estamos redirigiendo al inicio de sesión"
      actionLabel="Ir a iniciar sesión"
      ready
      countdownKey="password-reset-login"
      onContinue={() => router.replace("/auth/login")}
    />;
  }
  if (mode === "verify" && verificationSucceeded) {
    const isCheckingSession = checkingSession || session.isPending || session.isFetching;
    const queryFailed = !isCheckingSession && (session.isError || !session.session);
    const sessionError = sessionCheckError || (queryFailed
      ? session.isError
        ? errorMessage(session.error)
        : "Lo sentimos! No pudimos recuperar su información. Intente nuevamente."
      : "");
    const destination = !isCheckingSession && !sessionError && session.session
      ? session.session.authenticated ? "/" : "/auth/login"
      : null;
    return <ConfirmationSuccess
      title="¡Email verificado!"
      description="Tu dirección de email fue verificada correctamente"
      information={isCheckingSession ? "Estamos comprobando tu sesión…" : sessionError ? "No pudimos comprobar tu sesión." : destination === "/" ? "Te redirigiremos al inicio en 3 segundos" : "Te redirigiremos a iniciar sesión en 3 segundos"}
      actionLabel={destination === "/" ? "Ir al inicio" : "Ir a iniciar sesión"}
      ready={!!destination}
      countdownKey={destination === "/" ? "home" : destination === "/auth/login" ? "login" : null}
      error={sessionError}
      retryLabel="Reintentar comprobación"
      retryingLabel="Comprobando sesión…"
      onRetry={retrySessionCheck}
      onContinue={() => { if (destination) router.replace(destination); }}
    />;
  }
  return <section className="auth-panel"><h1>{titles[mode]}</h1><form onSubmit={event => void handleSubmit(submit)(event)} noValidate>
    {mode === "forgot" ? <div className="field"><label htmlFor="recovery-email">Email</label><input id="recovery-email" type="email" autoComplete="email" placeholder="nombre@ejemplo.com" {...register("email")} aria-invalid={!!errors.email} aria-describedby="recovery-error" /><p id="recovery-error" className="error">{errors.email?.message}</p></div> : mode === "reset" ? <div className="field"><label htmlFor="new-password">Nueva contraseña</label><input id="new-password" type="password" autoComplete="new-password" {...register("password")} aria-invalid={!!errors.password} aria-describedby="reset-help reset-error" /><p id="reset-help" className="muted">Entre 8 y 128 caracteres.</p><p id="reset-error" className="error">{errors.password?.message}</p></div> : <p>Confirme su dirección de email para completar la verificación.</p>}
    <button className="button wide" disabled={isSubmitting || done}>{isSubmitting ? "Un momento…" : mode === "forgot" ? "Enviar enlace" : mode === "reset" ? "Guardar contraseña" : "Verificar email"}</button>
  </form>{feedback ? <p className={failed ? "error mt-4" : "notice mt-4"} role={failed ? "alert" : "status"}>{feedback}</p> : null}<p className="mt-6"><Link href={mode === "verify" ? "/" : "/auth/login"}>{mode === "verify" ? "Volver al Home" : "Volver a ingresar"}</Link></p></section>;
}
