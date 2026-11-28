import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_DELIVERY_PREFERENCES,
  parseDeliveryPreferences,
  type DeliveryPreferences,
} from "@pinar/shared";
import { useServerI18n } from "@/lib/i18n";

interface DeliveryPreferencesContextValue extends DeliveryPreferences {
  /** Whether the server can choose the collection of a new capture. */
  autoCaptureDestinationAvailable: boolean;
  available: boolean;
  patch: (partial: Partial<DeliveryPreferences>) => Promise<void>;
  /** Reads GET /api/preferences again, e.g. after the AI settings change what the server can do. */
  refresh: () => Promise<void>;
}

/** A read again asked by superseded patches: the latest operation when the last of them settled. */
interface PendingReconcile {
  settledAt: number;
  timer: ReturnType<typeof setTimeout>;
}

const DeliveryPreferencesContext = createContext<DeliveryPreferencesContextValue | null>(null);

// The GET and PATCH answers of /api/preferences: the preferences, plus whether
// the server can choose a collection (AI configured and a way to choose). A
// server that omits that field counts as able; only an explicit false says no.
export function deliveryPreferencesFromBody(body: unknown): { autoCaptureDestinationAvailable: boolean; preferences: DeliveryPreferences } | null {
  if (typeof body !== "object" || body === null) return null;
  return {
    autoCaptureDestinationAvailable: (body as Record<string, unknown>).autoCaptureDestinationAvailable !== false,
    preferences: parseDeliveryPreferences(body),
  };
}

export function DeliveryPreferencesProvider({ children }: { children: ReactNode }) {
  const { language, setLanguage } = useServerI18n();
  const languageRef = useRef(language);
  languageRef.current = language;
  const [preferences, setPreferences] = useState(DEFAULT_DELIVERY_PREFERENCES);
  const [available, setAvailable] = useState(false);
  const [autoCaptureDestinationAvailable, setAutoCaptureDestinationAvailable] = useState(true);

  // Reads and patches share one numbering: each takes the next number when
  // it starts. Its answer (or a patch's rollback) is applied only while it
  // is still the latest operation and the provider is mounted, so neither an
  // older read nor an older patch overwrites what a newer one applied (a
  // settings patch still in flight when the assistant's confirmation
  // refreshes the preferences, say).
  const latestOperation = useRef(0);
  // The number of the latest read, and the read again a superseded patch
  // asks for (see reconcileAfterPatch).
  const latestRead = useRef(0);
  const reconcile = useRef<PendingReconcile | null>(null);
  const refresh = useCallback(async () => {
    const read = ++latestOperation.current;
    latestRead.current = read;
    try {
      const response = await fetch("/api/preferences");
      const body: unknown = await response.json().catch(() => null);
      if (read !== latestOperation.current) return;
      const next = deliveryPreferencesFromBody(body);
      if (!response.ok || next == null) {
        setAvailable(false);
        return;
      }
      setPreferences(next.preferences);
      setAutoCaptureDestinationAvailable(next.autoCaptureDestinationAvailable);
      setAvailable(true);
      if (next.preferences.language != null && next.preferences.language !== languageRef.current) {
        setLanguage(next.preferences.language);
      }
    } catch {
      if (read === latestOperation.current) setAvailable(false);
    }
  }, [setLanguage]);

  useEffect(() => {
    void refresh();
    return () => {
      latestOperation.current += 1;
      if (reconcile.current) clearTimeout(reconcile.current.timer);
      reconcile.current = null;
    };
  }, [refresh]);

  // A patch a newer operation overtook drops its own answer, yet its write
  // may have landed after that operation read the server. Once it settles,
  // the preferences are read again, unless a read started since. The
  // patches that settle in the same turn share one read (the first one
  // schedules it, the others move its mark), and a read never asks for
  // another one, so this cannot loop.
  const reconcileAfterPatch = useCallback(() => {
    const settledAt = latestOperation.current;
    const pending = reconcile.current;
    if (pending) {
      pending.settledAt = Math.max(pending.settledAt, settledAt);
      return;
    }
    const next: PendingReconcile = {
      settledAt,
      timer: setTimeout(() => {
        reconcile.current = null;
        if (latestRead.current > next.settledAt) return;
        void refresh();
      }, 0),
    };
    reconcile.current = next;
  }, [refresh]);

  const patch = useCallback(async (partial: Partial<DeliveryPreferences>) => {
    // A read still pending was sent before this write: its answer is older.
    const operation = ++latestOperation.current;
    const latest = () => operation === latestOperation.current;
    const previous = preferences;
    setPreferences((current) => ({ ...current, ...partial }));
    try {
      const response = await fetch("/api/preferences", {
        body: JSON.stringify(partial),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!latest()) {
        reconcileAfterPatch();
        return;
      }
      const next = deliveryPreferencesFromBody(body);
      if (!response.ok || next == null) {
        setPreferences(previous);
        return;
      }
      setPreferences(next.preferences);
      setAutoCaptureDestinationAvailable(next.autoCaptureDestinationAvailable);
    } catch {
      if (latest()) setPreferences(previous);
      else reconcileAfterPatch();
    }
  }, [preferences, reconcileAfterPatch]);

  const value = useMemo(
    () => ({
      ...preferences,
      autoCaptureDestinationAvailable,
      available,
      patch,
      refresh,
    }),
    [autoCaptureDestinationAvailable, available, patch, preferences, refresh],
  );

  return (
    <DeliveryPreferencesContext.Provider value={value}>
      {children}
    </DeliveryPreferencesContext.Provider>
  );
}

/**
 * The preferences of the enclosing provider, or null outside one (the
 * assistant panel refreshes them after it changed them, when it can).
 */
export function useOptionalDeliveryPreferences(): DeliveryPreferencesContextValue | null {
  return useContext(DeliveryPreferencesContext);
}

export function useDeliveryPreferences() {
  const context = useContext(DeliveryPreferencesContext);
  if (!context) {
    throw new Error("useDeliveryPreferences must be used inside DeliveryPreferencesProvider");
  }
  return context;
}
