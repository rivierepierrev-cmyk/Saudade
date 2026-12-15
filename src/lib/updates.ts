/** Automatic updates, page side (electron/updater.cjs does the work). */
import { useEffect, useState } from 'react';

export interface UpdateState {
  supported: boolean;
  enabled: boolean;
  current: string;
  status: 'idle' | 'checking' | 'none' | 'downloading' | 'ready' | 'error';
  version: string | null;
  percent: number;
  error: string | null;
}

interface UpdatesBridge {
  get: () => Promise<UpdateState>;
  check: () => Promise<void>;
  install: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;
  onChange: (listener: (state: UpdateState) => void) => () => void;
}

const bridge: UpdatesBridge | undefined =
  typeof window !== 'undefined' ? (window.saudadeDesktop as unknown as { updates?: UpdatesBridge } | undefined)?.updates : undefined;

/** The update state, kept current; null outside the desktop app. */
export function useUpdates(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => {
    if (!bridge) return;
    bridge.get().then(setState);
    return bridge.onChange(setState);
  }, []);
  return state;
}

export const checkForUpdates = () => bridge?.check();
export const installUpdate = () => bridge?.install();
export const setAutoUpdates = (enabled: boolean) => bridge?.setEnabled(enabled);

// ---- Phone app (src/mobile/appUpdate.ts) ------------------------------------------

export interface PhoneUpdateState {
  current: string;
  status: 'checking' | 'none' | 'available' | 'installing' | 'permission' | 'error';
  version: string | null;
  /** Signed APK of the new version; null when only a debug APK was published. */
  apkUrl: string | null;
  error: string | null;
}

let phone: PhoneUpdateState = { current: import.meta.env.VITE_APP_VERSION ?? '', status: 'none', version: null, apkUrl: null, error: null };
let phoneChecked = false;
const phoneListeners = new Set<(s: PhoneUpdateState) => void>();
const setPhone = (patch: Partial<PhoneUpdateState>) => {
  phone = { ...phone, ...patch };
  phoneListeners.forEach((l) => l(phone));
};

/** Looks for a newer release. */
export async function checkPhoneUpdate(): Promise<void> {
  phoneChecked = true;
  setPhone({ status: 'checking', error: null });
  try {
    const { findPhoneUpdate } = await import('../mobile/appUpdate');
    const found = await findPhoneUpdate();
    setPhone(found ? { status: 'available', version: found.version, apkUrl: found.apkUrl } : { status: 'none', version: null, apkUrl: null });
  } catch (e) {
    setPhone({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

/** Downloads the new APK and opens Android's installer. */
export async function startPhoneUpdate(): Promise<void> {
  if (!phone.apkUrl) return;
  setPhone({ status: 'installing', error: null });
  try {
    const { installPhoneUpdate } = await import('../mobile/appUpdate');
    const r = await installPhoneUpdate(phone.apkUrl);
    setPhone({ status: r.needsPermission ? 'permission' : 'available' });
  } catch (e) {
    setPhone({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

/** The phone app's update state (checked once at start); null outside the phone app. */
export function usePhoneUpdate(enabled: boolean): PhoneUpdateState | null {
  const [state, setState] = useState<PhoneUpdateState>(phone);
  useEffect(() => {
    if (!enabled) return;
    phoneListeners.add(setState);
    if (!phoneChecked) void checkPhoneUpdate();
    return () => {
      phoneListeners.delete(setState);
    };
  }, [enabled]);
  return enabled ? state : null;
}
