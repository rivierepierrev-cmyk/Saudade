// Nextcloud over WebDAV (electron/sync.cjs): computer A reaches the folder through a
// (fake) Nextcloud server, computer B has the same folder on its disk (Nextcloud's
// client). They read each other; images, compaction, an unreachable server, restarts.
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { createSync, parsePropfind } = require('../electron/sync.cjs');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const plain = { protect: (b) => b.toString('hex'), unprotect: (s) => Buffer.from(s, 'hex') };
const root = tmp('dav-root-'); // the user's Nextcloud files
const PREFIX = '/remote.php/dav/files/riviere pierre/';
const USER = 'riviere pierre'; const PASSWORD = 'mot-de-passe-application';
let down = false;
const log = [];

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  log.push(`${req.method} ${p}`);
  if (down) { res.writeHead(503); return res.end(); }
  if (req.headers.authorization !== 'Basic ' + Buffer.from(`${USER}:${PASSWORD}`).toString('base64')) { res.writeHead(401); return res.end(); }
  if (!p.startsWith(PREFIX.slice(0, -1))) { res.writeHead(404); return res.end(); }
  const file = path.join(root, p.slice(PREFIX.length));
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (req.method === 'PROPFIND') {
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      const href = (n) => encodeURI(n).replace(/&/g, '&amp;');
      const entries = [`<d:response><d:href>${href(p)}/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>`];
      for (const name of fs.readdirSync(file)) {
        const st = fs.statSync(path.join(file, name));
        entries.push(st.isDirectory()
          ? `<d:response><d:href>${href(`${p}/${name}`)}/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>`
          : `<d:response><d:href>${href(`${p}/${name}`)}</d:href><d:propstat><d:prop><d:getcontentlength>${st.size}</d:getcontentlength><d:resourcetype/></d:prop></d:propstat></d:response>`);
      }
      res.writeHead(207, { 'Content-Type': 'application/xml' });
      return res.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${entries.join('')}</d:multistatus>`);
    }
    if (req.method === 'GET') {
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      const data = fs.readFileSync(file); const range = /bytes=(\d+)-/.exec(req.headers.range || '');
      if (range) { const from = Number(range[1]); if (from >= data.length) { res.writeHead(416); return res.end(); } res.writeHead(206); return res.end(data.subarray(from)); }
      res.writeHead(200); return res.end(data);
    }
    if (req.method === 'PUT') { fs.writeFileSync(file, body); res.writeHead(201); return res.end(); }
    if (req.method === 'MKCOL') { if (fs.existsSync(file)) { res.writeHead(405); return res.end(); } fs.mkdirSync(file); res.writeHead(201); return res.end(); }
    if (req.method === 'DELETE') { fs.rmSync(file, { force: true, recursive: true }); res.writeHead(204); return res.end(); }
    res.writeHead(405); res.end();
  });
});

server.listen(0, '127.0.0.1', async () => {
  try {
    const port = server.address().port;
    const shared = path.join(root, 'Saudade-sync'); // also B's folder, as the Nextcloud client keeps it
    const spec = (password = PASSWORD) => JSON.stringify({ url: `http://127.0.0.1:${port}/remote.php/dav/files/riviere%20pierre/Saudade-sync`, user: USER, password });
    const dataA = tmp('dav-a-'); const dataB = tmp('dav-b-');
    const A = createSync(dataA, plain); const B = createSync(dataB, plain);

    // PROPFIND answers: files only, names decoded
    assert.deepEqual([...parsePropfind('<D:multistatus xmlns:D="DAV:"><D:response><D:href>/x/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response><D:response><D:href>/x/a%20b.log</D:href><D:propstat><D:prop><D:getcontentlength>12</D:getcontentlength></D:prop></D:propstat></D:response></D:multistatus>')], [['a b.log', 12]]);

    // A: a wrong password is refused; the folder doesn't exist yet: created on enabling
    assert.match((await A.inspect(spec('faux'))).error, /identifiant ou mot de passe refusé/);
    assert.deepEqual(await A.inspect(spec()), { ok: true, used: false, others: 0 });
    assert.deepEqual(await A.enable(spec(), 'phrase de passe A'), { ok: true, joined: false });
    assert.ok(fs.existsSync(path.join(shared, 'saudade-sync.json')), 'header written over WebDAV');
    const st = A.status();
    assert.equal(st.enabled, true); assert.equal(st.transport, 'webdav'); assert.match(st.folder, /riviere%20pierre\/Saudade-sync$/);
    assert.ok(!fs.readFileSync(path.join(dataA, 'sync', 'config.json'), 'utf8').includes(PASSWORD), 'password not stored in clear');

    // A writes, B (folder) reads it
    await A.append([{ c: '1', t: 'folders', list: ['Général'] }]);
    await A.append([{ c: '2', t: 'del', coll: 'extracts', id: 'e1' }]);
    assert.deepEqual(await B.inspect(shared), { ok: true, used: true, others: 1 });
    assert.deepEqual(await B.enable(shared, 'phrase de passe A'), { ok: true, joined: true });
    let r = await B.pull(); await B.ack(r.token);
    assert.deepEqual(r.events.map((e) => e.c), ['1', '2']);

    // B writes, A reads it over WebDAV, from where it stopped
    await B.append([{ c: '3', t: 'unlog', id: 'l1' }]);
    r = await A.pull(); await A.ack(r.token);
    assert.deepEqual(r.events.map((e) => e.c), ['3']);
    assert.equal(A.status().others, 1);
    await B.append([{ c: '4', t: 'unlog', id: 'l2' }]);
    r = await A.pull(); await A.ack(r.token);
    assert.deepEqual(r.events.map((e) => e.c), ['4'], 'only what is new (Range request)');
    assert.ok(log.some((l) => l.startsWith('GET ') && l.endsWith('.log')));

    // Images both ways
    const imgA = 'a'.repeat(32) + '.png'; const imgB = 'b'.repeat(32) + '.jpg';
    fs.mkdirSync(path.join(dataA, 'media'), { recursive: true }); fs.writeFileSync(path.join(dataA, 'media', imgA), Buffer.from([1, 2, 3]));
    fs.mkdirSync(path.join(dataB, 'media'), { recursive: true }); fs.writeFileSync(path.join(dataB, 'media', imgB), Buffer.from([4, 5]));
    await A.pull(); await B.pull(); await A.pull();
    assert.deepEqual([...fs.readFileSync(path.join(dataB, 'media', imgA))], [1, 2, 3]);
    assert.deepEqual([...fs.readFileSync(path.join(dataA, 'media', imgB))], [4, 5]);

    // Server unreachable: A's events wait, then go
    down = true;
    await A.append([{ c: '5', t: 'unlog', id: 'l3' }]);
    assert.match(A.status().error, /Nextcloud inaccessible/);
    down = false;
    await A.pull();
    assert.equal(A.status().error, null); assert.equal(A.status().pending, 0);
    r = await B.pull(); await B.ack(r.token);
    assert.deepEqual(r.events.map((e) => e.c), ['5']);

    // Compaction over WebDAV
    const oldName = `${A.status().deviceId}.log`;
    assert.equal((await A.compact([{ c: '1', t: 'folders', list: ['Général'] }, { c: '5', t: 'unlog', id: 'l3' }])).ok, true);
    const logs = fs.readdirSync(shared).filter((f) => f.endsWith('.log'));
    assert.ok(!logs.includes(oldName) && logs.includes(`${A.status().deviceId}-g1.log`), logs.join());
    r = await B.pull(); await B.ack(r.token);
    assert.deepEqual(r.events.map((e) => e.c), ['1', '5']);
    await A.append([{ c: '6', t: 'unlog', id: 'l4' }]);
    r = await B.pull(); await B.ack(r.token);
    assert.deepEqual(r.events.map((e) => e.c), ['6']);

    // A restarts: still connected (password kept, protected); turning it off forgets it
    const A2 = createSync(dataA, plain);
    assert.equal(A2.status().enabled, true); assert.equal(A2.status().transport, 'webdav');
    await B.append([{ c: '7', t: 'unlog', id: 'l5' }]);
    r = await A2.pull();
    assert.deepEqual(r.events.map((e) => e.c), ['7']);
    await A2.disable();
    assert.equal(createSync(dataA, plain).status().enabled, false);
    assert.ok(!fs.readFileSync(path.join(dataA, 'sync', 'config.json'), 'utf8').includes('riviere'), 'address forgotten');
    console.log('sync webdav tests OK');
  } catch (e) {
    console.error(e); process.exitCode = 1;
  } finally {
    server.close();
  }
});
