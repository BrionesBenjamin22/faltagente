"use client";

import { CircleCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./confirmation-success.module.css";

const REDIRECT_DELAY = 3_000;

type ConfirmationSuccessProps = {
  title: string;
  description: string;
  information: string;
  actionLabel: string;
  ready: boolean;
  countdownKey: string | null;
  error?: string;
  retryLabel?: string;
  retryingLabel?: string;
  onRetry?: () => Promise<void>;
  onContinue: () => void;
};

export function ConfirmationSuccess({
  title,
  description,
  information,
  actionLabel,
  ready,
  countdownKey,
  error = "",
  retryLabel = "Reintentar",
  retryingLabel = "Comprobando…",
  onRetry,
  onContinue,
}: ConfirmationSuccessProps) {
  const [progressState, setProgressState] = useState({ key: null as string | null, value: 0 });
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const cancelCountdown = useRef<(() => void) | null>(null);
  const continued = useRef(false);
  const continueRef = useRef(onContinue);
  const retryRef = useRef(onRetry);
  const progress = countdownKey && progressState.key === countdownKey ? progressState.value : 0;

  useEffect(() => {
    continueRef.current = onContinue;
    retryRef.current = onRetry;
  });
  useEffect(() => { headingRef.current?.focus(); }, []);

  const continueImmediately = useCallback(() => {
    if (!ready || error || continued.current) return;
    continued.current = true;
    cancelCountdown.current?.();
    continueRef.current();
  }, [ready, error]);

  useEffect(() => {
    continued.current = false;
    if (!ready || !countdownKey || error) return;

    let cancelled = false;
    let frame: number | undefined;
    let reducedMotionTimer: number | undefined;
    const startedAt = Date.now();
    const deadline = startedAt + REDIRECT_DELAY;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.clearTimeout(deadlineTimer);
      if (reducedMotionTimer !== undefined) window.clearTimeout(reducedMotionTimer);
      if (cancelCountdown.current === cancel) cancelCountdown.current = null;
    };
    const finish = () => {
      if (cancelled || continued.current) return;
      continued.current = true;
      setProgressState({ key: countdownKey, value: 1 });
      cancel();
      continueRef.current();
    };
    const update = () => {
      if (cancelled) return;
      const elapsed = Math.min(REDIRECT_DELAY, Math.max(0, Date.now() - startedAt));
      setProgressState({ key: countdownKey, value: elapsed / REDIRECT_DELAY });
      if (Date.now() >= deadline) {
        finish();
      } else if (reducedMotion) {
        reducedMotionTimer = window.setTimeout(update, Math.min(1_000, deadline - Date.now()));
      } else {
        frame = window.requestAnimationFrame(update);
      }
    };

    cancelCountdown.current?.();
    cancelCountdown.current = cancel;
    const deadlineTimer = window.setTimeout(finish, REDIRECT_DELAY);
    if (reducedMotion) reducedMotionTimer = window.setTimeout(update, 1_000);
    else frame = window.requestAnimationFrame(update);

    return cancel;
  }, [ready, countdownKey, error]);

  async function retry() {
    if (!retryRef.current || retrying) return;
    setRetrying(true);
    try {
      await retryRef.current();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <section className={`auth-panel ${styles.panel}`} aria-labelledby="confirmation-success-title">
      <div className={styles.icon} aria-hidden="true"><CircleCheck size={48} strokeWidth={1.8} /></div>
      <h1 id="confirmation-success-title" ref={headingRef} tabIndex={-1} aria-live="polite">{title}</h1>
      <p className={styles.description}>{description}</p>
      <p className={styles.information} aria-live="polite">{information}</p>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-label="Tiempo hasta continuar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
      >
        <span className={styles.progressFill} style={{ transform: `scaleX(${progress})` }} />
      </div>
      {error ? <div className={styles.error} role="alert">
        <p>{error}</p>
        {onRetry ? <button className="button secondary wide" type="button" onClick={() => void retry()} disabled={retrying}>
          {retrying ? retryingLabel : retryLabel}
        </button> : null}
      </div> : null}
      <button className="button wide" type="button" disabled={!ready || !!error} onClick={continueImmediately}>
        {actionLabel}
      </button>
    </section>
  );
}
