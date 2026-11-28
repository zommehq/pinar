// The real DeliveryPreferencesProvider run outside a DOM (shared by the
// provider's tests and the assistant's preferences refresh test).
import * as React from "react";
import type { ReactElement } from "react";
import { DeliveryPreferencesProvider, type useDeliveryPreferences } from "../../src/lib/delivery-preferences";

type ContextValue = ReturnType<typeof useDeliveryPreferences>;
type Deps = readonly unknown[] | undefined;

// The repo has no DOM test environment and the server render keeps no state,
// so these tests run the real provider under a minimal hooks dispatcher. It
// sits in React's slot for the active dispatcher only while the provider
// function runs: state, refs, memos and effects live in plain slots, effects
// run after each render, and every render returns the context value the
// provider builds. The i18n context answers English with a stable setter.
const reactInternals = (React as unknown as {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
}).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const i18n = { language: "en", setLanguage: () => undefined };

export function hostProvider() {
  const slots: unknown[] = [];
  const pendingEffects: Array<() => void> = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0;
  const changed = (previous: Deps, next: Deps) =>
    previous === undefined || next === undefined || next.some((value, index) => !Object.is(value, previous[index]));
  function memo<T>(factory: () => T, deps: Deps): T {
    const index = cursor++;
    const previous = slots[index] as { deps: Deps; value: T } | undefined;
    if (previous && !changed(previous.deps, deps)) return previous.value;
    const value = factory();
    slots[index] = { deps, value };
    return value;
  }
  const dispatcher = {
    useCallback: <T,>(callback: T, deps: Deps) => memo(() => callback, deps),
    useContext: () => i18n,
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const index = cursor++;
      const previous = slots[index] as { deps: Deps } | undefined;
      if (previous && !changed(previous.deps, deps)) return;
      slots[index] = { deps };
      pendingEffects.push(() => {
        cleanups.get(index)?.();
        const cleanup = effect();
        if (typeof cleanup === "function") cleanups.set(index, cleanup);
      });
    },
    useMemo: <T,>(factory: () => T, deps: Deps) => memo(factory, deps),
    useRef: <T,>(initial: T) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index] as { current: T };
    },
    useState: <T,>(initial: T | (() => T)) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      const setState = (next: T | ((current: T) => T)) => {
        slots[index] = typeof next === "function" ? (next as (current: T) => T)(slots[index] as T) : next;
      };
      return [slots[index] as T, setState] as const;
    },
  };
  return {
    render(): ContextValue {
      cursor = 0;
      const previous = reactInternals.H;
      reactInternals.H = dispatcher;
      let element: ReactElement<{ value: ContextValue }>;
      try {
        element = DeliveryPreferencesProvider({ children: null }) as ReactElement<{ value: ContextValue }>;
      } finally {
        reactInternals.H = previous;
      }
      for (const effect of pendingEffects.splice(0)) effect();
      return element.props.value;
    },
    unmount() {
      for (const cleanup of cleanups.values()) cleanup();
      cleanups.clear();
    },
  };
}
