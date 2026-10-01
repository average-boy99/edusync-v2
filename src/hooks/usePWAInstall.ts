import { useState, useEffect } from 'react';

/**
 * usePWAInstall
 * ─────────────────────────────────────────────────────────────────────────────
 * Captures the browser's `beforeinstallprompt` event so we can show a custom
 * "Add to Home Screen" banner instead of the browser's default UI.
 *
 * Persistence rules:
 *  - The banner shows until the user ACCEPTS the install (clicks "Add ✓").
 *  - Clicking "Not now" snoozes the banner for 3 days, then it reappears.
 *  - Once installed (or accepted), the banner never shows again.
 *  - Uses localStorage so the state survives tab/browser restarts.
 *
 * iOS Safari:
 *  - `beforeinstallprompt` never fires on iOS Safari.
 *  - We detect iOS + non-standalone mode and return `showIOSBanner = true`
 *    so the UI can show manual "Share → Add to Home Screen" instructions.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const STORAGE_KEY = 'pwa-install-state';
const SNOOZE_DAYS = 3;

type InstallState = 'pending' | 'snoozed-until' | 'installed';

function getStoredState(): { state: InstallState; snoozeUntil?: number } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: 'pending' };
    return JSON.parse(raw);
  } catch {
    return { state: 'pending' };
  }
}

function isIOS(): boolean {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent) && !(window as any).MSStream;
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (window.navigator as any).standalone === true;
}

export function usePWAInstall() {
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isSnoozed, setIsSnoozed] = useState(false);
  const [isIOSDevice, setIsIOSDevice] = useState(false);

  useEffect(() => {
    // Already installed in standalone mode — never show banner
    if (isStandalone()) {
      setIsInstalled(true);
      return;
    }

    // iOS detection
    setIsIOSDevice(isIOS());

    // Check stored install state
    const stored = getStoredState();

    if (stored.state === 'installed') {
      setIsInstalled(true);
      return;
    }

    if (stored.state === 'snoozed-until' && stored.snoozeUntil) {
      if (Date.now() < stored.snoozeUntil) {
        setIsSnoozed(true);
      } else {
        // Snooze expired — reset to pending so banner shows again
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: 'pending' }));
      }
    }

    // Capture the browser's install prompt (Chrome/Edge/Android)
    const handler = (e: Event) => {
      e.preventDefault(); // Stop browser showing its own prompt
      setInstallPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handler);

    // Mark as installed when the user installs via any path
    const onInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: 'installed' }));
    };
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  /** Trigger the native install prompt and mark as installed on acceptance. */
  const promptInstall = async (): Promise<'accepted' | 'dismissed'> => {
    if (!installPrompt) return 'dismissed';
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setInstallPrompt(null);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: 'installed' }));
    }
    return outcome as 'accepted' | 'dismissed';
  };

  /**
   * Snooze the banner for SNOOZE_DAYS days.
   * The banner will reappear after the snooze period.
   * It will NEVER permanently dismiss until the user accepts the install.
   */
  const snooze = () => {
    const snoozeUntil = Date.now() + SNOOZE_DAYS * 24 * 60 * 60 * 1000;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: 'snoozed-until', snoozeUntil }));
    setIsSnoozed(true);
  };

  // Show the Android/Chrome banner if:
  // - browser fired beforeinstallprompt
  // - not installed, not snoozed
  const showBanner = !!installPrompt && !isInstalled && !isSnoozed;

  // Show iOS instructions banner if:
  // - iOS device, not in standalone mode, not installed, not snoozed
  const showIOSBanner = isIOSDevice && !isInstalled && !isSnoozed;

  return { showBanner, showIOSBanner, promptInstall, snooze, isInstalled };
}
