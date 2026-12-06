"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { authService } from "./service";
import type { Session } from "./types";
import { errorMessage } from "@/lib/http";
import { NotificationProvider, useNotify } from "@/features/notifications/notifications";
import { SESSION_RECOVERY_NOTICE_DURATION } from "./session-constants";
const SessionContext = createContext<ReturnType<typeof useSessionState> | null>(null);
export const sessionKey = ["session"] as const;
function useSessionState() {
  const notify = useNotify();
  const client = useQueryClient();
  const query = useQuery({ queryKey: sessionKey, queryFn: authService.session, retry: false, staleTime: 0 });
  const [now, setNow] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const [recoveryNoticeVisible, setRecoveryNoticeVisible] = useState(false);
  const [recoveryNoticeDeadline, setRecoveryNoticeDeadline] = useState(0);
  const recoveryEpisode = useRef(false);
  const recoveryDeadline = useRef(0);
  const recoveryTimer = useRef<number | null>(null);
  const [homeLocation, setHomeLocation] = useState<{ owner: string; id: string } | null>(null);
  const expires = query.data?.accessExpiresAt ? Date.parse(query.data.accessExpiresAt) : 0;
  const warningSeconds = Number(process.env.NEXT_PUBLIC_SESSION_WARNING_SECONDS ?? "120");
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const start = setTimeout(tick, 0);
    const warning = setTimeout(tick, Math.max(0, expires - warningSeconds * 1000 - Date.now()));
    const expiration = setTimeout(tick, Math.max(0, expires - Date.now()));
    return () => { clearTimeout(start); clearTimeout(warning); clearTimeout(expiration); };
  }, [expires, warningSeconds]);
  const expired = expires > 0 && now >= expires;
  const { refetch } = query;
  useEffect(() => { if (expired) void refetch(); }, [expired, refetch]);
  async function synchronize() { await client.invalidateQueries({ queryKey: sessionKey }); }
  const session: Session | undefined = expired && query.data ? { ...query.data, authenticated: false, user: null } : query.data;
  const recoveryAvailable = !session?.authenticated && !!session?.refreshAvailable;
  useEffect(() => {
    if (!recoveryAvailable) {
      recoveryEpisode.current = false;
      recoveryDeadline.current = 0;
      return;
    }

    if (!recoveryEpisode.current) {
      recoveryEpisode.current = true;
      recoveryDeadline.current = Date.now() + SESSION_RECOVERY_NOTICE_DURATION;
      setRecoveryNoticeDeadline(recoveryDeadline.current);
      setRecoveryNoticeVisible(true);
    }

    const expire = () => {
      const remaining = recoveryDeadline.current - Date.now();
      if (remaining > 0) {
        recoveryTimer.current = window.setTimeout(expire, remaining);
      } else {
        recoveryTimer.current = null;
        setRecoveryNoticeVisible(false);
      }
    };
    recoveryTimer.current = window.setTimeout(expire, Math.max(0, recoveryDeadline.current - Date.now()));
    return () => {
      if (recoveryTimer.current !== null) window.clearTimeout(recoveryTimer.current);
      recoveryTimer.current = null;
    };
  }, [recoveryAvailable]);
  async function refresh(recovery = false) {
    setPending(true); setFeedback("");
    try {
      await authService.refresh();
      await synchronize();
      const message = "Sesión renovada correctamente.";
      if (recovery) notify.success(message, { id: "session-recovery", duration: 3000 });
      else setFeedback(message);
    }
    catch (error) { await synchronize(); setFeedback(errorMessage(error)); }
    finally { setPending(false); }
  }
  async function logout() {
    setPending(true); setFeedback("");
    try { await authService.logout(); setHomeLocation(null); client.clear(); await refetch(); notify.success("Sesión cerrada correctamente.", { id: "session-logout" }); }
    catch (error) { setFeedback(errorMessage(error)); }
    finally { setPending(false); }
  }
  function dismissRecoveryNotice() {
    if (recoveryTimer.current !== null) window.clearTimeout(recoveryTimer.current);
    recoveryTimer.current = null;
    setRecoveryNoticeVisible(false);
  }
  const owner = session?.user?.id ?? "visitor";
  const selectedHomeLocation = homeLocation?.owner === owner ? homeLocation.id : session?.user?.primaryLocation?.id ?? "";
  function selectHomeLocation(id: string) { setHomeLocation({ owner, id }); }
  async function clearRevokedSession() { setHomeLocation(null); client.clear(); await refetch(); }
  return { ...query, session, synchronize, refresh, logout, feedback, pending, now, expires, selectedHomeLocation, selectHomeLocation, clearRevokedSession, recoveryNoticeVisible: recoveryAvailable && recoveryNoticeVisible, recoveryNoticeDeadline, dismissRecoveryNotice };
}
function SessionProvider({ children }: { children: ReactNode }) {
  const state = useSessionState();
  return <SessionContext value={state}>{children}</SessionContext>;
}
export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } }));
  return <QueryClientProvider client={client}><NotificationProvider><SessionProvider>{children}</SessionProvider></NotificationProvider></QueryClientProvider>;
}
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("SessionProvider required");
  return value;
}
