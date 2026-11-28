// Same-tab signal that the AI settings changed (saved or key removed). The
// settings dialog announces it after the server accepted the change; views
// that derive state from /api/ai/status (the voice microphone) read it again.

const listeners = new Set<() => void>();

export function announceAiSettingsChanged() {
  [...listeners].forEach((listener) => listener());
}

export function onAiSettingsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
