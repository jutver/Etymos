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
import { useLocation } from "react-router-dom";
import type { MyFeedbackState } from "@etymos/shared";
import { useAuth } from "./auth";
import { useAppStore } from "./store";
import { EMPTY_FEEDBACK_STATE, fetchMyFeedbackState } from "./feedbackQueries";

const REFRESH_MS = 30_000;
const ROUTE_THROTTLE_MS = 4_000;

export interface FeedbackContextValue extends MyFeedbackState {
  loaded: boolean;
  error: string | null;
  refresh: () => Promise<MyFeedbackState | null>;
}

const DEFAULT_VALUE: FeedbackContextValue = {
  ...EMPTY_FEEDBACK_STATE,
  loaded: false,
  error: null,
  refresh: async () => null,
};

const FeedbackContext = createContext<FeedbackContextValue>(DEFAULT_VALUE);

/**
 * Loads the signed-in user's Feedback visibility, segment-eligible questions,
 * and prior-submission count. Refreshes on mount, route changes (throttled to
 * 4s, immediate when opening /feedback), tab visibility regain, 30s background
 * poll, and plan/credit changes.
 */
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const plan = useAppStore((s) => s.plan);
  const standardCredits = useAppStore((s) => s.standardCredits);
  const premiumCredits = useAppStore((s) => s.premiumCredits);
  const { pathname } = useLocation();

  const [state, setState] = useState<MyFeedbackState>(EMPTY_FEEDBACK_STATE);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedRef = useRef<number>(0);
  const inFlightRef = useRef<Promise<MyFeedbackState | null> | null>(null);

  const refresh = useCallback(async (): Promise<MyFeedbackState | null> => {
    if (!userId) {
      setState(EMPTY_FEEDBACK_STATE);
      setLoaded(true);
      return EMPTY_FEEDBACK_STATE;
    }
    if (inFlightRef.current) return inFlightRef.current;

    const req = fetchMyFeedbackState()
      .then((next) => {
        lastFetchedRef.current = Date.now();
        setState((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        setError(null);
        setLoaded(true);
        return next;
      })
      .catch((err: unknown) => {
        console.error("Failed to load feedback state", err);
        setError(err instanceof Error ? err.message : "Failed to load feedback");
        setLoaded(true);
        return null;
      })
      .finally(() => {
        inFlightRef.current = null;
      });

    inFlightRef.current = req;
    return req;
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh, plan, standardCredits, premiumCredits]);

  useEffect(() => {
    if (!userId) return;
    const now = Date.now();
    if (pathname === "/feedback" || now - lastFetchedRef.current >= ROUTE_THROTTLE_MS) {
      void refresh();
    }
  }, [pathname, userId, refresh]);

  useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, refresh]);

  const value = useMemo<FeedbackContextValue>(
    () => ({
      ...state,
      loaded,
      error,
      refresh,
    }),
    [state, loaded, error, refresh],
  );

  return <FeedbackContext.Provider value={value}>{children}</FeedbackContext.Provider>;
}

export function useFeedback(): FeedbackContextValue {
  return useContext(FeedbackContext);
}
