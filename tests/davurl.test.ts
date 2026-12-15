import assert from 'assert';
import { normalizeDavUrl, userInDavUrl } from '../src/lib/sync/davUrl';

const root = 'nuage04.apps.education.fr/remote.php/dav/files/riviere%20pierre';
assert.equal(normalizeDavUrl(root), 'https://nuage04.apps.education.fr/remote.php/dav/files/riviere%20pierre/Saudade-sync');
assert.equal(normalizeDavUrl(root + '/'), 'https://nuage04.apps.education.fr/remote.php/dav/files/riviere%20pierre/Saudade-sync');
assert.equal(normalizeDavUrl('https://n.fr/remote.php/dav/files/jean/Cours/Saudade'), 'https://n.fr/remote.php/dav/files/jean/Cours/Saudade');
assert.equal(normalizeDavUrl('http://127.0.0.1:8080/dav/Saudade-sync'), 'http://127.0.0.1:8080/dav/Saudade-sync');
assert.equal(normalizeDavUrl('https://n.fr/remote.php/webdav'), 'https://n.fr/remote.php/webdav/Saudade-sync');
assert.equal(normalizeDavUrl('https://n.fr/remote.php/webdav/Docs'), 'https://n.fr/remote.php/webdav/Docs');
assert.equal(normalizeDavUrl('  '), '');
assert.equal(userInDavUrl(root), 'riviere pierre');
assert.equal(userInDavUrl('https://n.fr/remote.php/webdav'), '');
console.log('dav url tests OK');
