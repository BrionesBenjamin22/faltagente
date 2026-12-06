"use client";

import { useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AccountNotice } from "@/components/account-notice";
import { SESSION_RECOVERY_NOTICE_DURATION } from "./session-constants";
import styles from "./session-recovery-notice.module.css";

export function SessionRecoveryNotice({
  visible,
  deadline,
  description,
  actions,
  feedback,
  pending,
  onDismiss,
}: {
  visible: boolean;
  deadline: number;
  description: string;
  actions: ReactNode;
  feedback?: string;
  pending: boolean;
  onDismiss: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!visible) return;
    const update = () => setNow(Date.now());
    update();
    const interval = window.setInterval(update, 50);
    return () => window.clearInterval(interval);
  }, [visible, deadline]);

  const remaining = Math.max(0, deadline - now);
  return (
    <AnimatePresence initial={false}>
      {visible ? (
        <motion.div
          key="session-recovery-notice"
          className={styles.wrapper}
          initial={{ opacity: 0, y: reducedMotion ? 0 : -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reducedMotion ? 0 : -4 }}
          transition={{ duration: reducedMotion ? 0 : 0.15 }}
        >
          <AccountNotice
            title="Recuperá tu sesión"
            description={description}
            actions={actions}
            feedback={feedback}
          />
          <button
            type="button"
            className={styles.close}
            aria-label="Cerrar aviso de sesión"
            disabled={pending}
            onClick={onDismiss}
          >
            <X size={18} aria-hidden="true" />
          </button>
          <div className={styles.track} aria-hidden="true">
            <div
              className={styles.progress}
              data-testid="session-recovery-progress"
              style={{ transform: `scaleX(${remaining / SESSION_RECOVERY_NOTICE_DURATION})` }}
            />
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
