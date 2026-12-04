/**
 * Hardening tests: where a credential may be sent, how long and how much a request may
 * take, and registry lookups that a hand-edited or imported profile could aim at
 * Object.prototype.
 *
 * Run: npm test
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
    OFFICIAL_BASE_URL, isLocalHost, checkBaseUrl, serverWarning,
} = require('../id.trakteer.streamdock.sdPlugin/plugin/lib/server-url');
const {
    MAX_RESPONSE_BYTES, buildBroadcastRequest, buildWidgetRequest, buildTestAlertRequest, sendRequest,
} = require('../id.trakteer.streamdock.sdPlugin/plugin/lib/trakteer-api');
const registry = require('../id.trakteer.streamdock.sdPlugin/plugin/lib/endpoints');

const KEY = 'fakestreamkey01';

/** Start a throwaway HTTP server on loopback. */
async function serve(t, handler) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
    return `http://127.0.0.1:${server.address().port}`;
}

// ── which server a key may go to ─────────────────────────────────────────────

test('https is accepted for any host; only the official server counts as official', () => {
    const official = checkBaseUrl('');
    assert.equal(official.ok, true);
    assert.equal(official.url, OFFICIAL_BASE_URL);
    assert.equal(official.official, true);
    assert.equal(checkBaseUrl('HTTPS://WS.TRAKTEER.ID/').official, true, 'case and trailing slash do not matter');
    assert.equal(checkBaseUrl('ws.trakteer.id').official, true, 'no scheme means https');

    const other = checkBaseUrl('https://overlay.example.com');
    assert.equal(other.ok, true);
    assert.equal(other.official, false);
    assert.equal(other.host, 'overlay.example.com');
    assert.equal(checkBaseUrl('https://ws.trakteer.id:8443').official, false, 'another port is another server');
});

test('plain http is accepted only for this machine, the local network and dev names', () => {
    const local = [
        'http://localhost:9123', 'http://127.0.0.1:9123', 'http://127.8.0.1', 'http://10.1.2.3',
        'http://172.16.0.5', 'http://172.31.255.1', 'http://192.168.1.20:8080', 'http://[::1]:9000',
        'http://[fd12:3456::1]', 'http://ws.trakteer.lab', 'http://overlay.test', 'http://pc.local',
        'http://app.localhost',
    ];
    for (const url of local) assert.equal(checkBaseUrl(url).ok, true, url);

    const remote = [
        'http://ws.trakteer.id', 'http://example.com', 'http://8.8.8.8', 'http://172.32.0.1',
        'http://192.169.0.1', 'http://[2001:db8::1]', 'http://[fd::1]', 'http://lab.example.com',
        'http://localhost.example.com',
    ];
    for (const url of remote) assert.deepEqual(checkBaseUrl(url), { ok: false, error: 'use https' }, url);
});

test('an address with a user name in it is refused, however official it looks', () => {
    for (const url of ['https://ws.trakteer.id@evil.example', 'https://user:pass@ws.trakteer.id', 'http://a@localhost']) {
        assert.deepEqual(checkBaseUrl(url), { ok: false, error: 'invalid base URL' }, url);
    }
    assert.deepEqual(checkBaseUrl('https://exa mple.com'), { ok: false, error: 'invalid base URL' });
});

test('isLocalHost reads hostnames the way URL gives them', () => {
    assert.equal(isLocalHost('LOCALHOST'), true);
    assert.equal(isLocalHost(new URL('http://2130706433/').hostname), true, 'a decimal IPv4 is still 127.0.0.1');
    assert.equal(isLocalHost(''), false);
    assert.equal(isLocalHost(undefined), false);
});

test('the Property Inspector note: none for the official server, the host for any other', () => {
    assert.equal(serverWarning(''), null);
    assert.equal(serverWarning('https://ws.trakteer.id'), null);
    assert.match(serverWarning('https://overlay.example.com'), /overlay\.example\.com/);
    assert.match(serverWarning('http://ws.trakteer.lab'), /ws\.trakteer\.lab/, 'a dev server is still named');
    assert.match(serverWarning('http://ws.trakteer.id'), /unencrypted/);
    assert.match(serverWarning('https://ws.trakteer.id@evil.example'), /refuse/);
    assert.equal(serverWarning(42), null, 'a non-string setting falls back to the default server');
});

test('every request builder refuses plain http to a public host', () => {
    const base = 'http://ws.trakteer.id';
    assert.deepEqual(buildBroadcastRequest({ baseUrl: base, action: 'play', tokenId: KEY }), { ok: false, error: 'use https' });
    assert.deepEqual(
        buildWidgetRequest({ baseUrl: base, widget: 'timer', action: 'add', streamKey: KEY, values: { amount: 30 } }),
        { ok: false, error: 'use https' },
    );
    assert.deepEqual(buildTestAlertRequest({ baseUrl: base, media: 'tts', streamKey: KEY }), { ok: false, error: 'use https' });

    const dev = buildWidgetRequest({ baseUrl: 'http://ws.trakteer.lab/', widget: 'timer', action: 'add', streamKey: KEY, values: { amount: 30 } });
    assert.equal(dev.ok, true);
    assert.ok(dev.request.url.startsWith('http://ws.trakteer.lab/api/overlay/timer/control?'));
});

test('sendRequest itself refuses plain http to a public host, before any connection', async () => {
    const result = await sendRequest({ method: 'GET', url: `http://example.invalid/api?stream_key=${KEY}`, headers: {}, body: null });
    assert.deepEqual(result, { ok: false, status: null, body: null, error: 'use https' });
});

// ── how long and how much ────────────────────────────────────────────────────

test('the timeout bounds the whole request, not just the gaps between bytes', async (t) => {
    const base = await serve(t, (req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        const drip = setInterval(() => res.write('x'), 50);
        res.on('close', () => clearInterval(drip));
    });
    const started = Date.now();
    const result = await sendRequest({ method: 'GET', url: `${base}/slow`, headers: {}, body: null }, { timeoutMs: 300 });
    const elapsed = Date.now() - started;

    assert.equal(result.ok, false);
    assert.equal(result.error, 'timeout');
    assert.ok(elapsed < 1500, `answered after ${elapsed} ms; a byte every 50 ms must not keep it alive`);
});

test('a huge timeout setting is capped rather than overflowing to an instant timeout', async (t) => {
    const base = await serve(t, (req, res) => {
        setTimeout(() => res.end('{"ok":true}'), 50);
    });
    const result = await sendRequest({ method: 'GET', url: `${base}/ok`, headers: {}, body: null }, { timeoutMs: 1e12 });
    assert.equal(result.ok, true, result.error);
});

test('only the first 64 KB of a reply are read; the verdict still follows the status', async (t) => {
    const big = Buffer.alloc(1024 * 1024, 0x61);
    const base = await serve(t, (req, res) => {
        res.writeHead(req.url === '/fail' ? 400 : 200, { 'Content-Type': 'application/json' });
        res.end(big);
    });

    const failed = await sendRequest({ method: 'GET', url: `${base}/fail`, headers: {}, body: null });
    assert.equal(failed.ok, false);
    assert.equal(failed.status, 400);
    assert.equal(typeof failed.body, 'string');
    assert.ok(failed.body.length <= MAX_RESPONSE_BYTES, `kept ${failed.body.length} bytes`);
    assert.equal(failed.error, 'bad request');

    const passed = await sendRequest({ method: 'GET', url: `${base}/ok`, headers: {}, body: null });
    assert.equal(passed.ok, true);
    assert.equal(passed.status, 200);
});

// ── registry lookups ─────────────────────────────────────────────────────────

const PROTO_KEYS = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'];

test('a setting named after an Object property is an unknown widget, not a crash', () => {
    for (const key of PROTO_KEYS) {
        assert.equal(registry.findWidget(key), null, key);
        assert.equal(registry.findAction(key, 'play'), null, key);
        assert.equal(registry.resolveWidgetIcon(key, 'play', ''), 'Play', `${key}: the action icon still applies`);
        assert.equal(registry.resolveWidgetIcon(key, key, ''), null, key);
        assert.deepEqual(
            buildWidgetRequest({ widget: key, action: 'play', streamKey: KEY }),
            { ok: false, error: `unknown action ${key}/play` },
            key,
        );
    }
    assert.equal(registry.findWidget('timer'), registry.WIDGETS.timer);
});

test('a test alert media named after an Object property falls back to a text notification', () => {
    for (const key of PROTO_KEYS) {
        assert.equal(registry.resolveTestAlertMedia(key), 'notification', key);
        const built = buildTestAlertRequest({ media: key, streamKey: KEY });
        assert.equal(built.ok, true, key);
        assert.match(built.request.url, /\/alert-queue\/test\/notification\?/, key);
    }
    assert.equal(registry.resolveTestAlertMedia('youtube'), 'media-share-youtube', 'legacy ids still translate');
    assert.equal(registry.resolveTestAlertMedia(null), 'notification');
});
