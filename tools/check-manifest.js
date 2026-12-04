/**
 * Manifest / package sanity check.
 *
 * Catches the mistakes that make StreamDock silently refuse a plugin: a UUID that
 * does not match the folder, a Property Inspector path that is not on disk, a
 * referenced icon that does not exist, invalid JSON.
 *
 * Usage: node tools/check-manifest.js
 * Exit code 0 = all checks pass.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'id.trakteer.streamdock.sdPlugin');

const problems = [];
const checks = [];

function ok(label) { checks.push(`ok    ${label}`); }
function fail(label, detail) { problems.push(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }

/**
 * Run one check group and print `ok` only when that group itself added no failures.
 * Without this an unconditional ok() prints a passing line next to its own FAIL.
 */
function group(label, fn) {
    const before = problems.length;
    const detail = fn();
    if (problems.length === before) ok(detail ? `${label} — ${detail}` : label);
}

function exists(relative) {
    return fs.existsSync(path.join(PLUGIN_DIR, relative));
}

// 1. folder name must end in .sdPlugin
group('plugin folder ends with .sdPlugin', () => {
    if (!path.basename(PLUGIN_DIR).endsWith('.sdPlugin')) fail('plugin folder ends with .sdPlugin');
});

// 2. manifest parses
let manifest;
try {
    manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'manifest.json'), 'utf8'));
    ok('manifest.json parses');
} catch (err) {
    fail('manifest.json parses', err.message);
    report();
}

// 3. UUID prefix matches the folder id
const folderId = path.basename(PLUGIN_DIR).replace(/\.sdPlugin$/, '');
group(`every action UUID starts with ${folderId}.`, () => {
    for (const action of manifest.Actions || []) {
        if (typeof action.UUID !== 'string' || !action.UUID.startsWith(`${folderId}.`)) {
            fail(`action UUID prefixed with ${folderId}`, action.UUID);
        }
    }
});

// 4. UUIDs unique
const uuids = (manifest.Actions || []).map((a) => a.UUID);
group('action UUIDs are unique', () => {
    if (new Set(uuids).size !== uuids.length) fail('action UUIDs are unique');
});

// 5. the plugin dispatches on the LAST dot-segment of the UUID (see utils/plugin.js:
//    `data.action?.split('.').pop()`), so that segment must match a plugin.<name>
//    Per-widget buttons are registered in a loop over WIDGET_BUTTONS
//    (`plugin[button.id] = …`), so their suffixes count once that loop is present.
const entry = fs.readFileSync(path.join(PLUGIN_DIR, 'plugin', 'index.js'), 'utf8');
const { WIDGET_BUTTONS, buttonActions } = require(path.join(PLUGIN_DIR, 'plugin', 'lib', 'endpoints'));
const buttonIds = new Set(WIDGET_BUTTONS.map((b) => b.id));
const registersButtons = /for\s*\(\s*const button of WIDGET_BUTTONS\s*\)[\s\S]*?plugin\[button\.id\]\s*=/.test(entry);
group('every action UUID has a handler in plugin/index.js', () => {
    for (const uuid of uuids) {
        const handler = String(uuid).split('.').pop();
        if (buttonIds.has(handler) && registersButtons) continue;
        if (!new RegExp(`plugin\\.${handler}\\s*=`).test(entry)) {
            fail(`plugin/index.js defines a handler for "${handler}"`);
        }
    }
});

// 6. Property Inspector paths and their scripts exist
group('Property Inspector pages and their assets exist', () => {
    for (const action of manifest.Actions || []) {
        const pi = action.PropertyInspectorPath;
        if (!pi) { fail(`action ${action.UUID} declares PropertyInspectorPath`); continue; }
        if (!exists(pi)) { fail(`PropertyInspector exists: ${pi}`); continue; }
        const html = fs.readFileSync(path.join(PLUGIN_DIR, pi), 'utf8');
        for (const src of [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1])) {
            const resolved = path.resolve(path.dirname(path.join(PLUGIN_DIR, pi)), src);
            if (!fs.existsSync(resolved)) fail(`script referenced by ${pi} exists: ${src}`);
        }
        for (const href of [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1])) {
            const resolved = path.resolve(path.dirname(path.join(PLUGIN_DIR, pi)), href);
            if (!fs.existsSync(resolved)) fail(`stylesheet referenced by ${pi} exists: ${href}`);
        }
    }
});

// 7. every icon/image the manifest names is on disk
group('every manifest image exists', () => {
    const imageRefs = new Set();
    for (const action of manifest.Actions || []) {
        if (action.Icon) imageRefs.add(action.Icon);
        for (const state of action.States || []) if (state.Image) imageRefs.add(state.Image);
    }
    if (manifest.Icon) imageRefs.add(manifest.Icon);
    if (manifest.CategoryIcon) imageRefs.add(manifest.CategoryIcon);
    for (const ref of imageRefs) {
        // StreamDock also accepts an extensionless name; accept either form.
        if (!exists(ref) && !exists(`${ref}.png`)) fail(`image exists: ${ref}`);
    }
});

// 8. code path points at a real file
group('code path(s) resolve', () => {
    for (const field of ['CodePathWin', 'CodePathMac', 'CodePath']) {
        const value = manifest[field];
        if (value && !exists(value)) fail(`${field} exists: ${value}`);
    }
});

// 9. the Node-entry form requires the Nodejs block (bare .js CodePath without it
//    makes the StreamDock host restart the plugin forever — see docs/)
const pointsAtJs = [manifest.CodePathWin, manifest.CodePathMac, manifest.CodePath]
    .filter(Boolean).some((p) => p.endsWith('.js'));
if (pointsAtJs) {
    group('Nodejs.Version declared for a .js code path', () => {
        if (!manifest.Nodejs?.Version) fail('Nodejs.Version declared when CodePath points at a .js file');
        return manifest.Nodejs?.Version ? `version ${manifest.Nodejs.Version}` : '';
    });
}

// 10. no credential-looking default left in the manifest
group('no credential defaults in manifest', () => {
    for (const action of manifest.Actions || []) {
        for (const [key, value] of Object.entries(action.Settings || {})) {
            if (/token|key|secret|passcode/i.test(key) && value) {
                fail(`no credential default in manifest Settings.${key}`, String(value));
            }
        }
    }
});

// 11. plugin sources parse
group('plugin sources parse', () => {
    const sources = [
        'plugin/index.js',
        'plugin/lib/endpoints.js',
        'plugin/lib/trakteer-api.js',
        'plugin/lib/feedback.js',
        'plugin/lib/icons.js',
        'plugin/lib/press-guard.js',
        'plugin/lib/log-retention.js',
        'plugin/lib/server-url.js',
    ];
    for (const file of sources) {
        const full = path.join(PLUGIN_DIR, file);
        if (!fs.existsSync(full)) { fail(`source exists: ${file}`); continue; }
        try {
            new (require('node:vm').Script)(fs.readFileSync(full, 'utf8'), { filename: full });
        } catch (err) {
            fail(`source parses: ${file}`, err.message);
        }
    }
});

// 12. one manifest action per per-widget button, both ways, wired the same way: the
//     widget PI page, the widget's icon in the action list (40px) and on the key (144px),
//     and a default action the button actually offers.
group('one manifest action per widget button', () => {
    const prefix = `${folderId}.`;
    const declared = new Map((manifest.Actions || [])
        .filter((a) => typeof a.UUID === 'string' && buttonIds.has(a.UUID.slice(prefix.length)))
        .map((a) => [a.UUID.slice(prefix.length), a]));
    for (const button of WIDGET_BUTTONS) {
        const action = declared.get(button.id);
        if (!action) { fail(`manifest declares ${prefix}${button.id}`); continue; }
        if (action.PropertyInspectorPath !== 'propertyInspector/widget/index.html') {
            fail(`${button.id} uses the widget Property Inspector`, action.PropertyInspectorPath);
        }
        if (action.Icon !== `static/actions/${button.icon}.png`) {
            fail(`${button.id} action-list icon is static/actions/${button.icon}.png`, action.Icon);
        }
        const image = action.States?.[0]?.Image;
        if (image !== `static/icons/${button.icon}.png`) {
            fail(`${button.id} key image is static/icons/${button.icon}.png`, image);
        }
        if (!buttonActions(button.id).some((a) => a.id === action.Settings?.action)) {
            fail(`${button.id} default action is one the button offers`, action.Settings?.action);
        }
    }
    return `${WIDGET_BUTTONS.length} buttons`;
});

// 13. one version everywhere: the manifest is what Stream Dock shows, the package files
//     are what the lockfiles and `npm run pack` carry.
group('manifest and package versions agree', () => {
    const versions = {
        'manifest.json Version': manifest.Version,
        'package.json': JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version,
        'plugin/package.json': JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin', 'package.json'), 'utf8')).version,
    };
    if (new Set(Object.values(versions)).size !== 1) {
        fail('manifest and package versions agree', Object.entries(versions).map(([k, v]) => `${k}=${v}`).join(', '));
    }
    return `version ${manifest.Version}`;
});

report();

function report() {
    for (const line of checks) console.log(line);
    for (const line of problems) console.log(line);
    if (problems.length) {
        console.log(`\n${problems.length} problem(s)`);
        process.exit(1);
    }
    console.log(`\nall ${checks.length} check group(s) passed`);
    process.exit(0);
}
