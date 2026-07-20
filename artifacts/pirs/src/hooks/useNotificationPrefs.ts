import { useState, useCallback } from 'react';

const STORAGE_KEY = 'pirs:notifPrefs';

interface NotificationPrefs {
  browserPushEnabled: boolean;
  soundEnabled: boolean;
}

const DEFAULT_PREFS: NotificationPrefs = {
  browserPushEnabled: true,
  soundEnabled: true,
};

function loadPrefs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(prefs: NotificationPrefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // storage quota — silently ignore
  }
}

export function useNotificationPrefs() {
  const [prefs, setPrefs] = useState<NotificationPrefs>(() => loadPrefs());

  const setBrowserPushEnabled = useCallback((enabled: boolean) => {
    setPrefs(prev => {
      const next = { ...prev, browserPushEnabled: enabled };
      savePrefs(next);
      return next;
    });
  }, []);

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setPrefs(prev => {
      const next = { ...prev, soundEnabled: enabled };
      savePrefs(next);
      return next;
    });
  }, []);

  return {
    browserPushEnabled: prefs.browserPushEnabled,
    soundEnabled: prefs.soundEnabled,
    setBrowserPushEnabled,
    setSoundEnabled,
  };
}

/**
 * Play a short two-tone chime using Web Audio API.
 * Safe to call even if AudioContext is unavailable.
 */
export function playNotificationSound() {
  try {
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    gain.connect(ctx.destination);

    // Two notes: E5 (659 Hz) then G5 (784 Hz)
    [659, 784].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.18);
      osc.connect(gain);
      osc.start(ctx.currentTime + i * 0.18);
      osc.stop(ctx.currentTime + i * 0.18 + 0.25);
    });

    // Close context after sounds finish
    setTimeout(() => ctx.close(), 800);
  } catch {
    // AudioContext unavailable — silently ignore
  }
}
