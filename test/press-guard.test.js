/**
 * Press guard and log retention: the small pure helpers the plugin process uses on
 * every key press and once at start-up.
 *
 * Run: npm test
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { PRESS_COOLDOWN_MS, createPressGuard } = require('../id.trakteer.streamdock.sdPlugin/plugin/lib/press-guard');
const { LOG_MAX_AGE_DAYS, pruneLogs } = require('../id.trakteer.streamdock.sdPlugin/plugin/lib/log-retention');

// ── press guard ──────────────────────────────────────────────────────────────

test('the cooldown is half a second', () => {
    assert.equal(PRESS_COOLDOWN_MS, 500);
});

test('a key is busy from the press until the cooldown after its answer', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const guard = createPressGuard(500);

    assert.equal(guard.tryAcquire('k'), true, 'first press goes through');
    assert.equal(guard.tryAcquire('k'), false, 'a press while the request is in flight is dropped');

    guard.release('k');
    assert.equal(guard.tryAcquire('k'), false, 'just answered: still cooling down');
    t.mock.timers.tick(499);
    assert.equal(guard.tryAcquire('k'), false, 'one millisecond to go');
    t.mock.timers.tick(1);
    assert.equal(guard.isBusy('k'), false);
    assert.equal(guard.tryAcquire('k'), true, 'free again after the cooldown');
});

test('keys never block each other', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const guard = createPressGuard(500);

    assert.equal(guard.tryAcquire('a'), true);
    assert.equal(guard.tryAcquire('b'), true, 'another key is not held up by the first');
    guard.release('a');
    t.mock.timers.tick(500);
    assert.equal(guard.isBusy('a'), false);
    assert.equal(guard.isBusy('b'), true, 'b is still in flight');
});

test('forget drops a key and its pending cooldown', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const guard = createPressGuard(500);

    guard.tryAcquire('gone');
    guard.release('gone');
    guard.forget('gone');
    assert.equal(guard.isBusy('gone'), false);
    assert.equal(guard.tryAcquire('gone'), true, 'a key that reappears starts fresh');

    // The forgotten timer must not free the new press early.
    t.mock.timers.tick(500);
    assert.equal(guard.isBusy('gone'), true, 'the new press is still in flight');
});

test('release on a key that was never claimed does nothing', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const guard = createPressGuard(500);
    guard.release('never');
    assert.equal(guard.isBusy('never'), false);
    assert.equal(guard.tryAcquire('never'), true);
});

// ── log retention ────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

function tempLogDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trakteer-logs-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function writeAged(dir, name, ageDays, now) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, 'x');
    const when = new Date(now - ageDays * DAY_MS);
    fs.utimesSync(file, when, when);
}

test('logs older than the retention are removed; recent ones and other files stay', (t) => {
    const dir = tempLogDir(t);
    const now = Date.now();
    writeAged(dir, '2026.1.1.log', LOG_MAX_AGE_DAYS + 1, now);
    writeAged(dir, '2026.11.30.log', LOG_MAX_AGE_DAYS - 1, now);
    writeAged(dir, 'notes.txt', 400, now);
    writeAged(dir, 'my.log', 400, now);
    fs.mkdirSync(path.join(dir, '2020.1.1.log'));

    const removed = pruneLogs(dir, { now });

    assert.deepEqual(removed, ['2026.1.1.log']);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['2020.1.1.log', '2026.11.30.log', 'my.log', 'notes.txt']);
});

test('the retention can be changed and a missing folder is not an error', (t) => {
    const dir = tempLogDir(t);
    const now = Date.now();
    writeAged(dir, '2026.12.1.log', 3, now);

    assert.deepEqual(pruneLogs(dir, { now, maxAgeDays: 7 }), []);
    assert.deepEqual(pruneLogs(dir, { now, maxAgeDays: 2 }), ['2026.12.1.log']);
    assert.deepEqual(pruneLogs(path.join(dir, 'missing')), []);
});
