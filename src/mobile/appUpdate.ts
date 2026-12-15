/**
 * Updates of the phone app: the latest release published by the CI (see
 * .github/workflows/build.yml) is compared with this version; its signed APK is
 * downloaded and handed to Android's installer (android/…/AppUpdatePlugin.java).
 */
import { registerPlugin } from '@capacitor/core';
import { isNewer } from '../lib/version';

const AppUpdate = registerPlugin<{ install(o: { url: string }): Promise<{ started?: boolean; needsPermission?: boolean }> }>('AppUpdate');

export const appVersion: string = import.meta.env.VITE_APP_VERSION ?? '0.0.0';
const REPO: string = import.meta.env.VITE_RELEASES_REPO ?? '';

export interface PhoneUpdate {
  version: string;
  /** The signed APK; null when the release only has a debug APK (it could not replace this app). */
  apkUrl: string | null;
}

/** The latest release when it is newer than this app, else null. */
export async function findPhoneUpdate(): Promise<PhoneUpdate | null> {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (r.status === 404) return null; // nothing published yet
  if (!r.ok) throw new Error(`GitHub : erreur ${r.status}`);
  const release = (await r.json()) as { tag_name: string; assets: Array<{ name: string; browser_download_url: string }> };
  const version = release.tag_name.replace(/^v/, '');
  if (!isNewer(version, appVersion)) return null;
  const apk = release.assets.find((a) => /-android\.apk$/.test(a.name));
  return { version, apkUrl: apk?.browser_download_url ?? null };
}

/** Downloads the APK and opens Android's installer. */
export const installPhoneUpdate = (apkUrl: string) => AppUpdate.install({ url: apkUrl });
