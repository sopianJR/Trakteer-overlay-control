/**
 * Runtime tests: the real plugin process, driven by a fake StreamDock host.
 *
 * These are the tests that prove the plugin actually works rather than merely
 * parses: a keyUp event goes in, an HTTP request lands on the mock trakteer-ws,
 * and the plugin answers the host with showOk / showAlert and a title.
 *
 * Run: npm test
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { startHost } = require('./helpers/fake-host');

const KNOWN_KEY = 'mockstreamkey01';
const MOCK = path.resolve(__dirname, '..', 'tools', 'mock-ws-server.js');

function startMock(env = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [MOCK, '0'], {
            env: { ...process.env, MOCK_KNOWN_KEY: KNOWN_KEY, ...env },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const received = [];
        let out = '';
        child.stdout.on('data', (c) => {
            out += c.toString();
            const lines = out.split('\n');
            out = lines.pop();
            for (const line of lines) if (line.trim()) received.push(JSON.parse(line));
        });
        let err = '';
        const onErr = (c) => {
            err += c.toString();
            const m = err.match(/http:\/\/127\.0\.0\.1:(\d+)/);
            if (m) {
                child.stderr.off('data', onErr);
                resolve({
                    baseUrl: `http://127.0.0.1:${m[1]}`,
                    received,
                    stop: () => new Promise((d) => { child.once('exit', d); child.kill('SIGTERM'); }),
                });
            }
        };
        child.stderr.on('data', onErr);
        child.once('error', reject);
        setTimeout(() => reject(new Error('mock did not start')), 5000).unref();
    });
}

const GENERIC = 'id.trakteer.streamdock.generic';
const WIDGET = 'id.trakteer.streamdock.widget';
const TESTALERT = 'id.trakteer.streamdock.testalert';

/** willAppear envelope, matching the shape documented in the SDK readme. */
function willAppear(action, context, settings) {
    return {
        action,
        event: 'willAppear',
        context,
        device: 'fake-device',
        payload: { settings, coordinates: { column: 0, row: 0 }, state: 0, isInMultiAction: false },
    };
}

function keyUp(action, context, settings) {
    return {
        action,
        event: 'keyUp',
        context,
        device: 'fake-device',
        payload: { settings, coordinates: { column: 0, row: 0 }, state: 0, isInMultiAction: false },
    };
}

test('plugin registers with the host on start', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());

    const registration = await host.waitFor((f) => f.event === 'registerPlugin');
    assert.equal(registration.uuid, 'fake-host-uuid');
});

test('willAppear sets a resting title from the stored settings', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    host.send(willAppear(GENERIC, 'ctx-title', { action: 'pause', label: '', tokenId: KNOWN_KEY }));

    const frame = await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-title');
    assert.equal(frame.payload.title, 'pause');
});

test('a custom label wins over the action name', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    host.send(willAppear(GENERIC, 'ctx-label', { action: 'next', label: 'Skip', tokenId: KNOWN_KEY }));

    const frame = await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-label');
    assert.equal(frame.payload.title, 'Skip');
});

test('keyUp on the generic action sends the broadcast request and answers showOk', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: mock.baseUrl, action: 'next', tokenId: KNOWN_KEY, label: '' };
    host.send(willAppear(GENERIC, 'ctx-ok', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-ok');
    host.send(keyUp(GENERIC, 'ctx-ok', settings));

    const okFrame = await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-ok');
    assert.equal(okFrame.event, 'showOk');

    const request = mock.received.find((r) => r.path === '/api/controls/next');
    assert.ok(request, `no request reached the mock; saw ${JSON.stringify(mock.received)}`);
    assert.equal(request.method, 'POST');
    assert.match(request.contentType, /application\/json/);
    assert.deepEqual(JSON.parse(request.body), { token_id: KNOWN_KEY });

    // and the button shows a short status
    const status = await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-ok' && f.payload.title === 'OK');
    assert.equal(status.payload.title, 'OK');
});

test('an offline overlay answers showAlert and an "overlay offline" status', async (t) => {
    const mock = await startMock({ MOCK_ROOM_ONLINE: '0' });
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: mock.baseUrl, action: 'play', tokenId: KNOWN_KEY, label: 'Play' };
    host.send(willAppear(GENERIC, 'ctx-404', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-404');
    host.send(keyUp(GENERIC, 'ctx-404', settings));

    await host.waitFor((f) => f.event === 'showAlert' && f.context === 'ctx-404');
    const status = await host.waitFor(
        (f) => f.event === 'setTitle' && f.context === 'ctx-404' && f.payload.title !== 'Play',
    );
    assert.match(status.payload.title.replace(/\n/g, ' '), /offline/);
});

test('an empty token never reaches the network', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: mock.baseUrl, action: 'next', tokenId: '', label: 'Next' };
    host.send(willAppear(GENERIC, 'ctx-empty', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-empty');
    const before = mock.received.length;
    host.send(keyUp(GENERIC, 'ctx-empty', settings));

    await host.waitFor((f) => f.event === 'showAlert' && f.context === 'ctx-empty');
    assert.equal(mock.received.length, before, 'no HTTP request should have been made');
});

test('the widget action drives a per-widget endpoint', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = {
        baseUrl: mock.baseUrl, widget: 'timer', action: 'add', streamKey: KNOWN_KEY, amount: 60, kind: '', label: '',
    };
    host.send(willAppear(WIDGET, 'ctx-widget', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-widget');
    host.send(keyUp(WIDGET, 'ctx-widget', settings));

    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-widget');

    const request = mock.received.find((r) => r.path === '/api/overlay/timer/control');
    assert.ok(request, `no timer request; saw ${JSON.stringify(mock.received)}`);
    assert.equal(request.method, 'GET');
    assert.equal(request.query.stream_key, KNOWN_KEY);
    assert.equal(request.query.action, 'add');
    assert.equal(request.query.amount, '60');
});

test('the widget action reports a bad stream key', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = {
        baseUrl: mock.baseUrl, widget: 'goal', action: 'hide', streamKey: 'wrongkey99999', amount: '', kind: '', label: 'Hide',
    };
    host.send(willAppear(WIDGET, 'ctx-401', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-401');
    host.send(keyUp(WIDGET, 'ctx-401', settings));

    await host.waitFor((f) => f.event === 'showAlert' && f.context === 'ctx-401');
    const status = await host.waitFor(
        (f) => f.event === 'setTitle' && f.context === 'ctx-401' && f.payload.title !== 'Hide',
    );
    // The status is wrapped onto button lines, so compare ignoring the line breaks.
    assert.match(status.payload.title.replace(/\n/g, ' '), /stream key/);
});

test('the test alert action calls the alert-queue test route, not newtip', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = {
        baseUrl: mock.baseUrl, media: 'gif', quantity: 2, streamKey: KNOWN_KEY,
        widgetType: 'alert-box', label: 'Test',
    };
    host.send(willAppear(TESTALERT, 'ctx-tip', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-tip');
    host.send(keyUp(TESTALERT, 'ctx-tip', settings));

    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-tip');

    const request = mock.received.find((r) => r.path === '/api/overlay/alert-queue/test/gif');
    assert.ok(request, `no test alert request; saw ${JSON.stringify(mock.received.map((r) => r.path))}`);
    assert.equal(request.method, 'GET');
    assert.equal(request.query.token, KNOWN_KEY);
    assert.equal(request.query.widget_type, 'alert-box');
    assert.equal(request.query.quantity, '2');

    assert.equal(
        mock.received.some((r) => r.path === '/api/controls/newtip'),
        false,
        'the dead newtip route must not be called any more',
    );
});

test('a test alert button saved by the newtip version still works', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    // Exactly what the previous release persisted: tokenId + a newtip media id.
    const legacy = { baseUrl: mock.baseUrl, media: 'youtube', quantity: 1, tokenId: KNOWN_KEY, label: 'Test' };
    host.send(willAppear(TESTALERT, 'ctx-legacy', legacy));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-legacy');
    host.send(keyUp(TESTALERT, 'ctx-legacy', legacy));

    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-legacy');

    const request = mock.received.find((r) => r.path === '/api/overlay/alert-queue/test/media-share-youtube');
    assert.ok(request, `legacy settings did not reach the test route; saw ${JSON.stringify(mock.received.map((r) => r.path))}`);
    assert.equal(request.query.token, KNOWN_KEY, 'the old tokenId is used as the stream key');
});

test('a test alert with no stream key never reaches the network', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: mock.baseUrl, media: 'gif', quantity: 1, streamKey: '', label: 'Test' };
    host.send(willAppear(TESTALERT, 'ctx-tip-nokey', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-tip-nokey');
    const before = mock.received.length;
    host.send(keyUp(TESTALERT, 'ctx-tip-nokey', settings));

    await host.waitFor((f) => f.event === 'showAlert' && f.context === 'ctx-tip-nokey');
    assert.equal(mock.received.length, before, 'no HTTP request should have been made');
});

test('didReceiveSettings refreshes the resting title', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    host.send(willAppear(WIDGET, 'ctx-upd', { widget: 'goal', action: 'hide', streamKey: KNOWN_KEY }));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-upd');

    host.send({
        action: WIDGET,
        event: 'didReceiveSettings',
        context: 'ctx-upd',
        device: 'fake-device',
        payload: { settings: { widget: 'goal', action: 'show', streamKey: KNOWN_KEY, label: '' } },
    });

    const frame = await host.waitFor(
        (f) => f.event === 'setTitle' && f.context === 'ctx-upd' && f.payload.title === 'Show',
    );
    assert.equal(frame.payload.title, 'Show');
});

test('the plugin process stays up and logs no uncaught error', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: mock.baseUrl, action: 'next', tokenId: KNOWN_KEY, label: '' };
    host.send(willAppear(GENERIC, 'ctx-live', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-live');
    host.send(keyUp(GENERIC, 'ctx-live', settings));
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-live');

    assert.equal(host.child.exitCode, null, 'plugin process should still be running');

    const { stderr } = await host.stop();
    await mock.stop();
    assert.equal(stderr.trim(), '', `plugin wrote to stderr: ${stderr}`);
});

test('the log file never contains a token or stream key', async (t) => {
    const fs = require('node:fs');
    const LOG_DIR = path.resolve(__dirname, '..', 'id.trakteer.streamdock.sdPlugin', 'plugin', 'log');
    const UNIQUE_KEY = 'leaktestkey0001';

    const mock = await startMock({ MOCK_KNOWN_KEY: UNIQUE_KEY });
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    // A query-string endpoint (widget) and a bodied one (broadcast): the query
    // string is the path that actually risked leaking a credential into the log.
    const widgetSettings = {
        baseUrl: mock.baseUrl, widget: 'timer', action: 'pause', streamKey: UNIQUE_KEY, amount: '', kind: '', label: '',
    };
    host.send(willAppear(WIDGET, 'ctx-leak-w', widgetSettings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-leak-w');
    host.send(keyUp(WIDGET, 'ctx-leak-w', widgetSettings));
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-leak-w');

    const genericSettings = { baseUrl: mock.baseUrl, action: 'next', tokenId: UNIQUE_KEY, label: '' };
    host.send(willAppear(GENERIC, 'ctx-leak-g', genericSettings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-leak-g');
    host.send(keyUp(GENERIC, 'ctx-leak-g', genericSettings));
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-leak-g');

    // milestone/polling echo the stream key back in their response body, so this press
    // proves the body never reaches the log, only the redacted request line does.
    const pollingSettings = {
        baseUrl: mock.baseUrl, widget: 'polling', action: 'hide-results', streamKey: UNIQUE_KEY, amount: '', kind: '', label: '',
    };
    host.send(willAppear(WIDGET, 'ctx-leak-p', pollingSettings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-leak-p');
    host.send(keyUp(WIDGET, 'ctx-leak-p', pollingSettings));
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-leak-p');

    // log4js flushes asynchronously; give it a moment before reading.
    await new Promise((r) => setTimeout(r, 400));

    const files = fs.existsSync(LOG_DIR) ? fs.readdirSync(LOG_DIR) : [];
    assert.ok(files.length > 0, 'the plugin should have written a log file');

    for (const file of files) {
        const contents = fs.readFileSync(path.join(LOG_DIR, file), 'utf8');
        const offending = contents.split('\n').filter((l) => l.includes(UNIQUE_KEY));
        assert.deepEqual(offending, [], `credential found in log/${file}`);
    }
});

// ── key icons ────────────────────────────────────────────────────────────────

const ICON_DIR = path.resolve(__dirname, '..', 'id.trakteer.streamdock.sdPlugin', 'static', 'icons');

/** What setImage must carry for an icon: its PNG file as a data URI. */
function iconUri(name) {
    return `data:image/png;base64,${fs.readFileSync(path.join(ICON_DIR, `${name}.png`)).toString('base64')}`;
}

function didReceive(action, context, settings) {
    return { action, event: 'didReceiveSettings', context, device: 'fake-device', payload: { settings } };
}

/** The images the plugin has sent to one key, in order. */
function imagesFor(host, context) {
    return host.frames.filter((f) => f.event === 'setImage' && f.context === context).map((f) => f.payload.image);
}

test('willAppear puts the icon for the action on the key', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    host.send(willAppear(GENERIC, 'ctx-icon-play', { action: 'play', label: '', tokenId: KNOWN_KEY }));

    const frame = await host.waitFor((f) => f.event === 'setImage' && f.context === 'ctx-icon-play');
    assert.equal(frame.payload.image, iconUri('Play'));
    assert.equal(frame.payload.target, 0, 'hardware and software');
});

test('each kind of button gets its own icon', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    host.send(willAppear(TESTALERT, 'ctx-icon-tts', { media: 'tts', streamKey: KNOWN_KEY }));
    // A button saved by the newtip version: its media id is legacy, its icon must still resolve.
    host.send(willAppear(TESTALERT, 'ctx-icon-legacy', { media: 'youtube', tokenId: KNOWN_KEY }));
    host.send(willAppear(WIDGET, 'ctx-icon-polling', { widget: 'polling', action: 'hide-results', streamKey: KNOWN_KEY }));
    host.send(willAppear(WIDGET, 'ctx-icon-timer', { widget: 'timer', action: 'add', streamKey: KNOWN_KEY }));

    const wait = (ctx) => host.waitFor((f) => f.event === 'setImage' && f.context === ctx);
    assert.equal((await wait('ctx-icon-tts')).payload.image, iconUri('SpeakerHigh'));
    assert.equal((await wait('ctx-icon-legacy')).payload.image, iconUri('YoutubeLogo'));
    assert.equal((await wait('ctx-icon-polling')).payload.image, iconUri('SubtitlesSlash'));
    assert.equal((await wait('ctx-icon-timer')).payload.image, iconUri('Plus'));
});

test('an icon setting overrides the automatic one; one that is not shipped is ignored', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    host.send(willAppear(GENERIC, 'ctx-icon-own', { action: 'pause', icon: 'Star', tokenId: KNOWN_KEY }));
    host.send(willAppear(GENERIC, 'ctx-icon-bad', { action: 'pause', icon: '../static/key', tokenId: KNOWN_KEY }));

    const wait = (ctx) => host.waitFor((f) => f.event === 'setImage' && f.context === ctx);
    assert.equal((await wait('ctx-icon-own')).payload.image, iconUri('Star'));
    assert.equal((await wait('ctx-icon-bad')).payload.image, iconUri('Pause'), 'falls back to the action icon');
});

test('changing the icon setting sends a new image; unrelated edits do not resend it', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    const ctx = 'ctx-icon-change';
    host.send(willAppear(GENERIC, ctx, { action: 'play', label: '', tokenId: KNOWN_KEY }));
    await host.waitFor((f) => f.event === 'setImage' && f.context === ctx);

    // Typing a label in the Property Inspector saves settings, with the icon unchanged...
    host.send(didReceive(GENERIC, ctx, { action: 'play', label: 'Renamed', tokenId: KNOWN_KEY }));
    // ...and only then is the icon picked.
    host.send(didReceive(GENERIC, ctx, { action: 'play', label: 'Renamed', icon: 'Star', tokenId: KNOWN_KEY }));
    await host.waitFor((f) => f.event === 'setImage' && f.context === ctx && f.payload.image === iconUri('Star'));

    // Frames arrive in order, so a resend after the label edit would sit between these two.
    assert.deepEqual(imagesFor(host, ctx), [iconUri('Play'), iconUri('Star')]);
    assert.ok(
        host.frames.some((f) => f.event === 'setTitle' && f.context === ctx && f.payload.title === 'Renamed'),
        'the label edit itself still reached the key',
    );
});

test('a key that reappears is given its icon again', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    const ctx = 'ctx-icon-again';
    const settings = { action: 'next', label: '', tokenId: KNOWN_KEY };
    host.send(willAppear(GENERIC, ctx, settings));
    host.send({ action: GENERIC, event: 'willDisappear', context: ctx, device: 'fake-device', payload: { settings } });
    host.send(willAppear(GENERIC, ctx, settings));
    // A title change after the second willAppear marks the end of its handling.
    host.send(didReceive(GENERIC, ctx, { ...settings, label: 'marker' }));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === ctx && f.payload.title === 'marker');

    assert.deepEqual(imagesFor(host, ctx), [iconUri('SkipForward'), iconUri('SkipForward')]);
});

test('the log never contains an icon image', async (t) => {
    const LOG_DIR = path.resolve(__dirname, '..', 'id.trakteer.streamdock.sdPlugin', 'plugin', 'log');
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    host.send(willAppear(GENERIC, 'ctx-icon-log', { action: 'play', label: '', tokenId: KNOWN_KEY }));
    await host.waitFor((f) => f.event === 'setImage' && f.context === 'ctx-icon-log');
    await new Promise((r) => setTimeout(r, 400));

    for (const file of fs.existsSync(LOG_DIR) ? fs.readdirSync(LOG_DIR) : []) {
        const contents = fs.readFileSync(path.join(LOG_DIR, file), 'utf8');
        assert.ok(!contents.includes('data:image/png;base64'), `an image data URI was logged in log/${file}`);
    }
});

// ── per-widget buttons ───────────────────────────────────────────────────────

const { WIDGET_BUTTONS, buttonActions, resolveButtonIcon } = require('../id.trakteer.streamdock.sdPlugin/plugin/lib/endpoints');
const buttonUuid = (id) => `id.trakteer.streamdock.${id}`;

test('every per-widget button shows its icon and answers a key press', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    for (const button of WIDGET_BUTTONS) {
        const ctx = `ctx-button-${button.id}`;
        const action = buttonActions(button.id)[0].id;
        const settings = { baseUrl: mock.baseUrl, action, streamKey: KNOWN_KEY, amount: 5, kind: 'support', label: '' };

        host.send(willAppear(buttonUuid(button.id), ctx, settings));
        const image = await host.waitFor((f) => f.event === 'setImage' && f.context === ctx);
        assert.equal(image.payload.image, iconUri(resolveButtonIcon(button.id, action)), `${button.id} icon`);

        host.send(keyUp(buttonUuid(button.id), ctx, settings));
        await host.waitFor((f) => (f.event === 'showOk' || f.event === 'showAlert') && f.context === ctx);
        assert.ok(
            host.frames.some((f) => f.event === 'showOk' && f.context === ctx),
            `${button.id}/${action} should answer showOk`,
        );
    }
});

test('a per-widget button sends to its own widget whatever settings.widget says', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    // Copied from a legacy key: `widget: 'goal'` must not redirect the Timer button.
    const timer = { baseUrl: mock.baseUrl, widget: 'goal', action: 'add', streamKey: KNOWN_KEY, amount: 60, label: '' };
    host.send(willAppear(buttonUuid('timer'), 'ctx-timer', timer));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-timer');
    assert.equal(host.frames.find((f) => f.event === 'setTitle' && f.context === 'ctx-timer').payload.title,
        'Add time\n(needs\namount)', 'the resting label comes from the timer action');
    host.send(keyUp(buttonUuid('timer'), 'ctx-timer', timer));
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-timer');

    const request = mock.received.find((r) => r.path === '/api/overlay/timer/control');
    assert.ok(request, `no timer request; saw ${JSON.stringify(mock.received)}`);
    assert.equal(request.query.action, 'add');
    assert.equal(request.query.amount, '60');

    // Soundboard spans two endpoints: the overlay action goes to the overlay route.
    const soundboard = { baseUrl: mock.baseUrl, action: 'toggle_hide', streamKey: KNOWN_KEY, label: '' };
    host.send(willAppear(buttonUuid('soundboard'), 'ctx-sb', soundboard));
    host.send(keyUp(buttonUuid('soundboard'), 'ctx-sb', soundboard));
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-sb');
    assert.ok(mock.received.some((r) => r.method === 'GET' && r.path === '/api/overlay/soundboard/control/toggle_hide'));
});

test('a per-widget button refuses an action it does not offer, without a request', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: mock.baseUrl, action: 'add', streamKey: KNOWN_KEY, amount: 60, label: '' };
    host.send(willAppear(buttonUuid('goal'), 'ctx-goal-add', settings));
    // An unknown action still gets the widget's icon rather than a blank key.
    const image = await host.waitFor((f) => f.event === 'setImage' && f.context === 'ctx-goal-add');
    assert.equal(image.payload.image, iconUri('Target'));

    const before = mock.received.length;
    host.send(keyUp(buttonUuid('goal'), 'ctx-goal-add', settings));
    await host.waitFor((f) => f.event === 'showAlert' && f.context === 'ctx-goal-add');
    assert.equal(mock.received.length, before, 'no HTTP request should have been made');
});

// ── one press at a time ──────────────────────────────────────────────────────

const { PRESS_COOLDOWN_MS } = require('../id.trakteer.streamdock.sdPlugin/plugin/lib/press-guard');

test('a key sends one request at a time: a quick second press is dropped', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const ctx = 'ctx-double';
    const settings = { baseUrl: mock.baseUrl, action: 'pause', streamKey: KNOWN_KEY, label: '' };
    const timerRequests = () => mock.received.filter((r) => r.path === '/api/overlay/timer/control').length;
    const answers = () => host.frames.filter((f) => f.event === 'showOk' && f.context === ctx).length;

    host.send(willAppear(buttonUuid('timer'), ctx, settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === ctx);

    // A double tap: both presses arrive before the first request has answered.
    host.send(keyUp(buttonUuid('timer'), ctx, settings));
    host.send(keyUp(buttonUuid('timer'), ctx, settings));
    await host.waitFor((f) => f.event === 'showOk' && f.context === ctx);
    // Still inside the cooldown after the answer: dropped too.
    host.send(keyUp(buttonUuid('timer'), ctx, settings));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(timerRequests(), 1, 'only the first press reached the server');
    assert.equal(answers(), 1, 'and only it was answered');

    // Once the cooldown has passed the key works again.
    await new Promise((r) => setTimeout(r, PRESS_COOLDOWN_MS));
    host.send(keyUp(buttonUuid('timer'), ctx, settings));
    await host.waitFor((f) => f.event === 'showOk' && f.context === ctx && answers() === 2);
    assert.equal(timerRequests(), 2);
});

test('another key is not held up by a busy one', async (t) => {
    const mock = await startMock();
    const host = await startHost();
    t.after(async () => { await host.stop(); await mock.stop(); });
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: mock.baseUrl, action: 'pause', streamKey: KNOWN_KEY, label: '' };
    for (const ctx of ['ctx-pair-a', 'ctx-pair-b']) {
        host.send(willAppear(buttonUuid('timer'), ctx, settings));
        await host.waitFor((f) => f.event === 'setTitle' && f.context === ctx);
    }
    host.send(keyUp(buttonUuid('timer'), 'ctx-pair-a', settings));
    host.send(keyUp(buttonUuid('timer'), 'ctx-pair-b', settings));
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-pair-a');
    await host.waitFor((f) => f.event === 'showOk' && f.context === 'ctx-pair-b');
});

// ── log retention ────────────────────────────────────────────────────────────

test('old SDK logs are pruned when the plugin starts; recent and foreign files stay', async (t) => {
    const fs = require('node:fs');
    const LOG_DIR = path.resolve(__dirname, '..', 'id.trakteer.streamdock.sdPlugin', 'plugin', 'log');
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const old = new Date(2000, 0, 1);
    const fixtures = {
        '2000.1.1.log': old, // an SDK log from long ago: pruned
        '1999.12.31.log': new Date(), // SDK-named but written today: kept
        'keep-me.txt': old, // not an SDK log: never touched
    };
    for (const [name, when] of Object.entries(fixtures)) {
        const file = path.join(LOG_DIR, name);
        fs.writeFileSync(file, 'fixture\n');
        fs.utimesSync(file, when, when);
    }
    t.after(() => {
        for (const name of Object.keys(fixtures)) fs.rmSync(path.join(LOG_DIR, name), { force: true });
    });

    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    assert.equal(fs.existsSync(path.join(LOG_DIR, '2000.1.1.log')), false, 'old log pruned');
    assert.equal(fs.existsSync(path.join(LOG_DIR, '1999.12.31.log')), true, 'recent log kept');
    assert.equal(fs.existsSync(path.join(LOG_DIR, 'keep-me.txt')), true, 'foreign file kept');
});

// ── settings a shared or hand-edited profile could carry ─────────────────────

test('a key set to plain http on a public host answers "use https" without a request', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { baseUrl: 'http://ws.trakteer.id', action: 'add', streamKey: KNOWN_KEY, amount: 60, label: '' };
    host.send(willAppear(buttonUuid('timer'), 'ctx-http', settings));
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-http');
    host.send(keyUp(buttonUuid('timer'), 'ctx-http', settings));

    await host.waitFor((f) => f.event === 'showAlert' && f.context === 'ctx-http');
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-http' && f.payload.title === 'use https');
});

test('a widget setting named after an Object property shows an error instead of crashing the key', async (t) => {
    const host = await startHost();
    t.after(() => host.stop());
    await host.waitFor((f) => f.event === 'registerPlugin');

    const settings = { widget: 'constructor', action: 'play', streamKey: KNOWN_KEY, label: '' };
    host.send(willAppear(WIDGET, 'ctx-proto', settings));
    // Before the own-property lookups this threw inside willAppear and the key got no title.
    await host.waitFor((f) => f.event === 'setTitle' && f.context === 'ctx-proto' && f.payload.title === 'play');
    host.send(keyUp(WIDGET, 'ctx-proto', settings));
    await host.waitFor((f) => f.event === 'showAlert' && f.context === 'ctx-proto');
});
