/**
 * Nextcloud WebDAV addresses as people paste them: "nuage.example.fr/remote.php/dav/files/jean%20dupont"
 * (no https://, the root of their files). Used by the sync settings, desktop and phone.
 */
export const DEFAULT_SYNC_FOLDER = 'Saudade-sync';

/** The folder's full address: https:// added, Saudade-sync when only the root of the files is given. */
export function normalizeDavUrl(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  // Only the root of the user's files: use a folder of its own.
  if (/\/remote\.php\/dav\/files\/[^/]+$/i.test(u) || /\/remote\.php\/webdav$/i.test(u)) {
    u = `${u}/${DEFAULT_SYNC_FOLDER}`;
  }
  return u;
}

/** The Nextcloud user named in the address (…/dav/files/<user>/…), if any. */
export function userInDavUrl(url: string): string {
  const m = /\/remote\.php\/dav\/files\/([^/?#]+)/i.exec(url);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}
