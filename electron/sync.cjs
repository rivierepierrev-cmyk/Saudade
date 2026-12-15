// Synchronisation through a shared folder: a folder of this computer kept in sync by
// a client (Nextcloud, Syncthing…), or a Nextcloud folder reached directly over
// WebDAV. Runs in the Electron main process; the merge itself is in
// src/lib/sync/model.ts. Same files as the phone app (src/mobile/webdavSync.ts).
//
// In the shared folder:
//   saudade-sync.json   salt of the key + a check value (no data)
//   <device>.log        this computer's events, one encrypted line each, only ever
//                       appended to, and only by this computer: no sync conflicts.
//                       Once compacted (see compact), <device>-g<N>.log replaces it.
//   media/<name>.enc    imported images, encrypted
// Locally, in <dataDir>/sync/: config.json (folder or WebDAV address, key, how far
// each other log was read), outbox.jsonl (events not yet in the folder, e.g. folder
// unreachable), meta.json (the merge clocks, kept for the page) and, with WebDAV,
// ownlog.txt: this computer's log, uploaded whole (WebDAV can't append to a file).
//
// Encryption: AES-256-GCM with a key derived from the passphrase by scrypt. The
// passphrase is never stored; the key is, protected by the system keychain
// (Electron safeStorage) when there is one.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HEADER = 'saudade-sync.json';
const CHECK = 'saudade-sync-ok';
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const LOG_RE = /^[0-9a-f]{16}(-g\d+)?\.log$/;
const deviceOf = (name) => name.slice(0, 16);
const MEDIA_RE = /^[0-9a-f]{32}\.[a-z0-9]{2,5}$/;

function encrypt(key, buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

function decrypt(key, buf) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

const deriveKey = (passphrase, salt) => crypto.scryptSync(String(passphrase).normalize('NFC'), salt, 32, SCRYPT);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/** "{…}" is a WebDAV address ({url, user, password}); anything else a folder of this computer. */
function parseWhere(where) {
  if (typeof where === 'string' && where.trim().startsWith('{')) {
    try {
      const spec = JSON.parse(where);
      if (spec && spec.url && spec.user && spec.password) return { webdav: { url: String(spec.url), user: String(spec.user), password: String(spec.password) } };
    } catch {
      // not JSON: a folder name starting with "{"
    }
  }
  return { folder: where };
}

const xmlText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Files (name → size) of a WebDAV PROPFIND answer; sub-folders and the folder itself left out. */
function parsePropfind(xml) {
  const out = new Map();
  for (const m of xml.matchAll(/<([a-z0-9]+:)?response\b[^>]*>([\s\S]*?)<\/\1response>/gi)) {
    const body = m[2];
    const href = /<([a-z0-9]+:)?href[^>]*>([^<]*)<\/\1href>/i.exec(body);
    if (!href || /<([a-z0-9]+:)?collection\b/i.test(body)) continue;
    let name = xmlText(href[2]).replace(/\/+$/, '').split('/').pop() || '';
    try {
      name = decodeURIComponent(name);
    } catch {
      // keep it as is
    }
    const size = /<([a-z0-9]+:)?getcontentlength[^>]*>(\d+)</i.exec(body);
    if (name) out.set(name, size ? Number(size[2]) : 0);
  }
  return out;
}

function appendDurable(file, text) {
  const fd = fs.openSync(file, 'a');
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * dataDir: the app's data folder. keyStore: { protect(buf) -> string, unprotect(string) -> buf }
 * (Electron safeStorage in the app, plain hex in tests). Every operation but status,
 * readMeta and writeMeta returns a promise; they run one after the other.
 */
function createSync(dataDir, keyStore) {
  const dir = path.join(dataDir, 'sync');
  const mediaDir = path.join(dataDir, 'media');
  fs.mkdirSync(dir, { recursive: true });
  const configFile = path.join(dir, 'config.json');
  const outboxFile = path.join(dir, 'outbox.jsonl');
  const metaFile = path.join(dir, 'meta.json');
  const mirrorFile = path.join(dir, 'ownlog.txt');

  const config = readJson(configFile, {});
  if (!config.deviceId) config.deviceId = crypto.randomBytes(8).toString('hex');
  config.offsets = config.offsets || {};
  const saveConfig = () => writeAtomic(configFile, JSON.stringify(config, null, 2));
  saveConfig();

  let key = null;
  let webdav = null; // {url, user, password} when the folder is reached over WebDAV
  let lastError = null;
  if ((config.folder || config.webdav) && config.key) {
    try {
      key = keyStore.unprotect(config.key);
      if (config.webdav) webdav = { ...config.webdav, password: keyStore.unprotect(config.webdav.password).toString('utf8') };
    } catch {
      key = null;
      lastError = 'Clé de synchronisation illisible : réactivez la synchronisation.';
    }
  }

  // One operation at a time (an append must not run in the middle of a pull).
  let queue = Promise.resolve();
  const serial = (task) => {
    const next = queue.then(task);
    queue = next.catch(() => undefined);
    return next;
  };

  const enabled = () => Boolean((config.folder || webdav) && key);
  const ownLogName = (generation = config.generation || 0) =>
    generation > 0 ? `${config.deviceId}-g${generation}.log` : `${config.deviceId}.log`;
  const otherLogNames = (files) => [...files.keys()].filter((f) => LOG_RE.test(f) && deviceOf(f) !== config.deviceId);
  const otherDevices = (files) => new Set(otherLogNames(files).map(deviceOf)).size;

  // ---- The shared folder, wherever it is --------------------------------------

  /** A folder of this computer. */
  function folderBackend(folder) {
    const at = (name) => path.join(folder, name);
    return {
      label: folder,
      async list(sub = '') {
        const d = at(sub);
        if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) return null;
        const out = new Map();
        for (const f of fs.readdirSync(d)) {
          const st = fs.statSync(path.join(d, f));
          if (st.isFile()) out.set(f, st.size);
        }
        return out;
      },
      async read(name, from = 0) {
        const file = at(name);
        if (!fs.existsSync(file)) return null;
        const size = fs.statSync(file).size;
        if (from >= size) return Buffer.alloc(0);
        const buf = Buffer.alloc(size - from);
        const fd = fs.openSync(file, 'r');
        try {
          fs.readSync(fd, buf, 0, buf.length, from);
        } finally {
          fs.closeSync(fd);
        }
        return buf;
      },
      async write(name, data) {
        const file = at(name);
        const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
        fs.writeFileSync(tmp, data);
        fs.renameSync(tmp, file);
      },
      async appendOwn(name, text) {
        const file = at(name);
        // After a crash in the middle of a line, start on a new one.
        let prefix = '';
        if (fs.existsSync(file) && fs.statSync(file).size > 0) {
          const fd = fs.openSync(file, 'r');
          const last = Buffer.alloc(1);
          fs.readSync(fd, last, 0, 1, fs.statSync(file).size - 1);
          fs.closeSync(fd);
          if (last.toString() !== '\n') prefix = '\n';
        }
        appendDurable(file, prefix + text);
      },
      async upload() {},
      async replaceOwn(name, text) {
        await this.write(name, text);
      },
      async remove(name) {
        fs.rmSync(at(name), { force: true });
      },
      async mkdir(sub = '') {
        if (!sub && !fs.existsSync(folder)) throw new Error('Dossier introuvable.');
        fs.mkdirSync(at(sub), { recursive: true });
      },
      ownLogBytes() {
        const file = at(ownLogName());
        return fs.existsSync(file) ? fs.statSync(file).size : 0;
      },
    };
  }

  /**
   * A Nextcloud folder over WebDAV. This computer's log is kept here (ownlog.txt) and
   * uploaded whole when the server is behind (config.uploaded: how much it has).
   */
  function webdavBackend(spec) {
    let base = spec.url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
    const auth = `Basic ${Buffer.from(`${spec.user}:${spec.password}`).toString('base64')}`;
    const url = (name) => (name ? `${base}/${name.split('/').filter(Boolean).map(encodeURIComponent).join('/')}` : base);
    const request = async (method, name, { body, headers } = {}) => {
      let r;
      try {
        r = await fetch(url(name), { method, body, headers: { Authorization: auth, ...headers }, signal: AbortSignal.timeout(60000) });
      } catch (e) {
        throw new Error(`serveur injoignable (${e.cause && e.cause.code ? e.cause.code : e.message})`);
      }
      return r;
    };
    const failure = (r, what) =>
      new Error(r.status === 401 ? 'identifiant ou mot de passe refusé' : r.status === 404 ? `${what} introuvable` : `${what} : erreur ${r.status}`);
    const ok = (r) => r.status >= 200 && r.status < 300;
    const mirrorText = () => (fs.existsSync(mirrorFile) ? fs.readFileSync(mirrorFile, 'utf8') : '');
    return {
      label: base,
      async list(sub = '') {
        const r = await request('PROPFIND', sub, {
          headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
          body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>',
        });
        if (r.status === 404) return null;
        if (r.status !== 207) throw failure(r, 'dossier');
        return parsePropfind(await r.text());
      },
      async read(name, from = 0) {
        const r = await request('GET', name, { headers: from > 0 ? { Range: `bytes=${from}-` } : {} });
        if (r.status === 404) return null;
        if (r.status === 416) return Buffer.alloc(0);
        if (!ok(r)) throw failure(r, name);
        const buf = Buffer.from(await r.arrayBuffer());
        return r.status === 206 || from === 0 ? buf : buf.subarray(from);
      },
      async write(name, data) {
        const r = await request('PUT', name, { body: data, headers: { 'Content-Type': 'application/octet-stream' } });
        if (!ok(r)) throw failure(r, `envoi de ${name}`);
      },
      async appendOwn(_name, text) {
        const current = mirrorText();
        appendDurable(mirrorFile, (current && !current.endsWith('\n') ? '\n' : '') + text);
      },
      /** Sends this computer's log when the server is behind. */
      async upload(name) {
        const size = fs.existsSync(mirrorFile) ? fs.statSync(mirrorFile).size : 0;
        if (size <= (config.uploaded || 0)) return;
        await this.write(name, fs.readFileSync(mirrorFile));
        config.uploaded = size;
        saveConfig();
      },
      async replaceOwn(name, text) {
        writeAtomic(mirrorFile, text);
        config.uploaded = 0;
        saveConfig();
        await this.upload(name);
      },
      async remove(name) {
        await request('DELETE', name);
      },
      async mkdir(sub = '') {
        const r = await request('MKCOL', sub);
        // 405: it exists already
        if (!ok(r) && r.status !== 405) throw failure(r, 'création du dossier');
      },
      ownLogBytes: () => (fs.existsSync(mirrorFile) ? fs.statSync(mirrorFile).size : 0),
    };
  }

  const backendOf = (where) => (where.webdav ? webdavBackend(where.webdav) : folderBackend(where.folder));
  const backend = () => (webdav ? webdavBackend(webdav) : config.folder ? folderBackend(config.folder) : null);
  const unreachable = (e) => `${webdav ? 'Nextcloud inaccessible' : 'Dossier de synchronisation inaccessible'} : ${e.message}`;

  // ---- Operations -----------------------------------------------------------------

  /** What a folder holds: a sync header (another computer already uses it) and logs. */
  const inspect = (where) =>
    serial(async () => {
      const place = parseWhere(where);
      if (place.folder !== undefined && (!place.folder || !fs.existsSync(place.folder) || !fs.statSync(place.folder).isDirectory())) {
        return { ok: false, error: 'Dossier introuvable.' };
      }
      try {
        const files = await backendOf(place).list();
        if (!files) return { ok: true, used: false, others: 0 };
        return { ok: true, used: files.has(HEADER), others: otherDevices(files) };
      } catch (e) {
        return { ok: false, error: `Connexion impossible : ${e.message}` };
      }
    });

  /** Turns synchronisation on with this folder: creates its header, or checks the passphrase. */
  const enable = (where, passphrase) =>
    serial(async () => {
      const place = parseWhere(where);
      if (place.folder !== undefined && (!place.folder || !fs.existsSync(place.folder) || !fs.statSync(place.folder).isDirectory())) {
        return { ok: false, error: 'Dossier introuvable.' };
      }
      if (!passphrase || String(passphrase).length < 8) return { ok: false, error: 'La phrase de passe doit faire au moins 8 caractères.' };
      const remote = backendOf(place);
      let k;
      let info;
      try {
        let files = await remote.list();
        if (!files) {
          await remote.mkdir();
          files = new Map();
        }
        info = { used: files.has(HEADER), others: otherDevices(files) };
        let header = null;
        if (files.has(HEADER)) {
          try {
            header = JSON.parse(((await remote.read(HEADER)) || Buffer.alloc(0)).toString('utf8'));
          } catch {
            header = null;
          }
        }
        if (header && header.salt) {
          k = deriveKey(passphrase, Buffer.from(header.salt, 'base64'));
          try {
            if (decrypt(k, Buffer.from(header.check, 'base64')).toString('utf8') !== CHECK) throw new Error();
          } catch {
            return { ok: false, error: 'Phrase de passe incorrecte pour ce dossier.' };
          }
        } else {
          const salt = crypto.randomBytes(16);
          k = deriveKey(passphrase, salt);
          header = { app: 'saudade-sync', version: 1, salt: salt.toString('base64'), check: encrypt(k, Buffer.from(CHECK)).toString('base64') };
          await remote.write(HEADER, JSON.stringify(header, null, 2));
        }
      } catch (e) {
        return { ok: false, error: `Connexion impossible : ${e.message}` };
      }
      key = k;
      webdav = place.webdav || null;
      config.folder = place.folder || null;
      config.webdav = webdav ? { url: webdav.url, user: webdav.user, password: keyStore.protect(Buffer.from(webdav.password, 'utf8')) } : null;
      config.key = keyStore.protect(k);
      config.offsets = {};
      config.lastSync = null;
      config.generation = 0;
      config.uploaded = 0;
      config.others = info.others;
      saveConfig();
      fs.rmSync(mirrorFile, { force: true });
      lastError = null;
      return { ok: true, joined: info.used && info.others > 0 };
    });

  const disable = () =>
    serial(async () => {
      key = null;
      webdav = null;
      config.folder = null;
      config.webdav = null;
      config.key = null;
      config.offsets = {};
      config.lastSync = null;
      config.uploaded = 0;
      config.others = 0;
      saveConfig();
      fs.rmSync(outboxFile, { force: true });
      fs.rmSync(mirrorFile, { force: true });
      writeAtomic(metaFile, '');
      lastError = null;
    });

  /** Events of this computer: kept in the outbox first, then copied to the folder. */
  const append = (events) =>
    serial(async () => {
      if (!enabled() || !Array.isArray(events) || events.length === 0) return;
      appendDurable(outboxFile, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
      await flush();
    });

  async function flush() {
    if (!enabled()) return;
    const remote = backend();
    try {
      const lines = fs.existsSync(outboxFile) ? fs.readFileSync(outboxFile, 'utf8').split('\n').filter(Boolean) : [];
      if (lines.length > 0) {
        await remote.appendOwn(ownLogName(), lines.map((l) => encrypt(key, Buffer.from(l)).toString('base64')).join('\n') + '\n');
        fs.rmSync(outboxFile, { force: true });
      }
      await remote.upload(ownLogName());
      lastError = null;
    } catch (e) {
      lastError = unreachable(e);
    }
  }

  /** Images: send the ones the folder lacks, fetch the ones this computer lacks. */
  async function syncMedia(remote) {
    fs.mkdirSync(mediaDir, { recursive: true });
    let listed = await remote.list('media');
    if (!listed) {
      await remote.mkdir('media');
      listed = new Map();
    }
    const local = new Set(fs.readdirSync(mediaDir).filter((f) => MEDIA_RE.test(f)));
    const there = new Set([...listed.keys()].filter((f) => f.endsWith('.enc')).map((f) => f.slice(0, -4)).filter((f) => MEDIA_RE.test(f)));
    for (const name of local) {
      if (!there.has(name)) await remote.write(`media/${name}.enc`, encrypt(key, fs.readFileSync(path.join(mediaDir, name))));
    }
    for (const name of there) {
      if (local.has(name)) continue;
      try {
        const data = await remote.read(`media/${name}.enc`);
        if (data) writeAtomic(path.join(mediaDir, name), decrypt(key, data));
      } catch {
        // still being uploaded, or not ours: next time
      }
    }
  }

  /**
   * New events of the other computers, from where they were last read. The read
   * positions move only on ack(token), once the page has applied and saved them.
   */
  const pull = () =>
    serial(async () => {
      if (!enabled()) return { events: [], token: null };
      await flush();
      const remote = backend();
      const events = [];
      const token = {};
      let unreadable = 0;
      try {
        const files = (await remote.list()) || new Map();
        if (config.others !== otherDevices(files)) {
          config.others = otherDevices(files);
          saveConfig();
        }
        await syncMedia(remote);
        for (const name of otherLogNames(files)) {
          const size = files.get(name);
          let from = config.offsets[name] || 0;
          if (size < from) from = 0; // replaced by the sync client: read it again (merging is idempotent)
          if (size === from) continue;
          const buf = await remote.read(name, from);
          if (!buf) continue;
          const end = buf.lastIndexOf(0x0a); // complete lines only
          if (end < 0) continue;
          for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
            if (!line) continue;
            try {
              events.push(JSON.parse(decrypt(key, Buffer.from(line, 'base64')).toString('utf8')));
            } catch {
              unreadable++;
            }
          }
          token[name] = from + end + 1;
        }
        lastError = unreadable > 0 ? `${unreadable} ligne(s) illisible(s) ignorée(s) (autre phrase de passe ?).` : null;
      } catch (e) {
        lastError = unreachable(e);
      }
      return { events, token };
    });

  /**
   * Replaces this computer's log by `events` (the page's compactEvents: the whole
   * state, each change with its original clock) under a new name, then removes the
   * old one. The other computers read the new file from its start; applying it
   * again is harmless. The outbox is part of that state, so it is emptied.
   */
  const compact = (events) =>
    serial(async () => {
      if (!enabled() || !Array.isArray(events) || events.length === 0) return { ok: false };
      const remote = backend();
      const previous = ownLogName();
      const generation = (config.generation || 0) + 1;
      const next = ownLogName(generation);
      const lines = events.map((e) => encrypt(key, Buffer.from(JSON.stringify(e))).toString('base64')).join('\n') + '\n';
      try {
        await remote.replaceOwn(next, lines);
      } catch (e) {
        lastError = unreachable(e);
        return { ok: false };
      }
      config.generation = generation;
      saveConfig();
      fs.rmSync(outboxFile, { force: true });
      if (previous !== next) await remote.remove(previous).catch(() => undefined);
      return { ok: true, bytes: Buffer.byteLength(lines) };
    });

  const ack = (token) =>
    serial(async () => {
      if (!enabled()) return;
      if (token) Object.assign(config.offsets, token);
      config.lastSync = new Date().toISOString();
      saveConfig();
    });

  function status() {
    const pending = fs.existsSync(outboxFile) ? fs.readFileSync(outboxFile, 'utf8').split('\n').filter(Boolean).length : 0;
    let others = config.others || 0;
    let ownLogBytes = 0;
    try {
      const remote = enabled() ? backend() : null;
      if (remote && !webdav && fs.existsSync(config.folder)) {
        const files = new Map(fs.readdirSync(config.folder).map((f) => [f, 0]));
        others = otherDevices(files);
      }
      ownLogBytes = remote ? remote.ownLogBytes() : 0;
    } catch {
      // folder unreachable: shown through lastError
    }
    return {
      enabled: enabled(),
      folder: webdav ? backend().label : config.folder || null,
      transport: webdav ? 'webdav' : 'folder',
      deviceId: config.deviceId,
      lastSync: config.lastSync || null,
      pending,
      others: enabled() ? others : 0,
      ownLogBytes,
      error: lastError,
    };
  }

  const readMeta = () => {
    try {
      return fs.readFileSync(metaFile, 'utf8');
    } catch {
      return '';
    }
  };
  const writeMeta = (text) => writeAtomic(metaFile, String(text));

  return { inspect, enable, disable, append, pull, ack, compact, status, readMeta, writeMeta, dir };
}

module.exports = { createSync, encrypt, decrypt, deriveKey, parsePropfind };
