/**
 * Packaging and local deploy (tools/pack.js, tools/deploy-local.js), without the
 * network: the file list is checked against the manifest, and deploy runs on
 * temporary folders standing in for the build and the Stream Dock plugins folder.
 *
 * Run: npm test
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { PLUGIN_NAME, SOURCE_DIR, collectFiles } = require('../tools/pack');
const { deploy, pluginsDirCandidates, readVersion } = require('../tools/deploy-local');

// ── pack ─────────────────────────────────────────────────────────────────────

test('the build carries every file the manifest refers to', () => {
    const files = new Set(collectFiles());
    const manifest = JSON.parse(fs.readFileSync(path.join(SOURCE_DIR, 'manifest.json'), 'utf8'));

    const refs = new Set(['manifest.json', manifest.CodePath, manifest.CodePathWin, manifest.CodePathMac, manifest.Icon, manifest.CategoryIcon]);
    for (const action of manifest.Actions) {
        refs.add(action.Icon);
        refs.add(action.PropertyInspectorPath);
        for (const state of action.States || []) refs.add(state.Image);
    }
    for (const ref of refs) {
        if (!ref) continue;
        const found = files.has(ref) || files.has(`${ref}.png`);
        assert.ok(found, `${ref} is missing from the build`);
    }
    for (const lib of ['plugin/lib/press-guard.js', 'plugin/lib/log-retention.js', 'plugin/package-lock.json']) {
        assert.ok(files.has(lib), `${lib} is missing from the build`);
    }
});

test('the build leaves out logs, node_modules and the repo-only files', () => {
    const files = collectFiles();
    const offending = files.filter((f) => /(^|\/)(node_modules|log)\//.test(f) || f.endsWith('.log'));
    assert.deepEqual(offending, []);
    assert.ok(files.every((f) => /^(manifest\.json|plugin\/|propertyInspector\/|static\/)/.test(f)), 'only plugin files');
    assert.deepEqual(files, [...files].sort(), 'sorted, so builds are reproducible');
});

// ── deploy ───────────────────────────────────────────────────────────────────

function tempTree(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trakteer-deploy-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const write = (rel, text) => {
        const file = path.join(root, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    };
    write('build/manifest.json', JSON.stringify({ Version: '9.9.9' }));
    write('build/plugin/index.js', 'new');
    fs.mkdirSync(path.join(root, 'plugins'));
    return {
        root,
        write,
        options: {
            buildDir: path.join(root, 'build'),
            pluginsDir: path.join(root, 'plugins'),
            backupRoot: path.join(root, 'backups'),
        },
        installed: path.join(root, 'plugins', PLUGIN_NAME),
    };
}

test('deploy replaces the installed plugin, keeps its log and backs the old one up', (t) => {
    const tree = tempTree(t);
    tree.write(`plugins/${PLUGIN_NAME}/manifest.json`, JSON.stringify({ Version: '0.0.1' }));
    tree.write(`plugins/${PLUGIN_NAME}/plugin/index.js`, 'old');
    tree.write(`plugins/${PLUGIN_NAME}/plugin/stale.js`, 'gone after deploy');
    tree.write(`plugins/${PLUGIN_NAME}/log/2026.12.3.log`, 'history');

    const result = deploy({ ...tree.options, now: new Date(2026, 11, 3, 10, 25, 9) });

    assert.equal(result.target, tree.installed);
    assert.equal(result.oldVersion, '0.0.1');
    assert.equal(result.newVersion, '9.9.9');
    assert.equal(fs.readFileSync(path.join(tree.installed, 'plugin', 'index.js'), 'utf8'), 'new');
    assert.equal(fs.existsSync(path.join(tree.installed, 'plugin', 'stale.js')), false, 'stale file removed');
    assert.equal(fs.readFileSync(path.join(tree.installed, 'log', '2026.12.3.log'), 'utf8'), 'history', 'log kept');

    assert.equal(result.backup, path.join(tree.options.backupRoot, '20261203-102509', PLUGIN_NAME));
    assert.equal(fs.readFileSync(path.join(result.backup, 'plugin', 'stale.js'), 'utf8'), 'gone after deploy');
    assert.equal(readVersion(result.backup), '0.0.1');
    assert.equal(fs.readdirSync(tree.options.pluginsDir).length, 1, 'no second copy in the plugins folder');
});

test('deploy installs fresh when nothing is installed yet', (t) => {
    const tree = tempTree(t);
    const result = deploy(tree.options);
    assert.equal(result.backup, null);
    assert.equal(result.oldVersion, null);
    assert.equal(readVersion(tree.installed), '9.9.9');
});

test('deploy keeps only the newest backups', (t) => {
    const tree = tempTree(t);
    tree.write(`plugins/${PLUGIN_NAME}/manifest.json`, JSON.stringify({ Version: '0.0.1' }));
    const now = new Date(2026, 11, 3, 10, 0, 0);
    for (let i = 0; i < 5; i++) deploy({ ...tree.options, keepBackups: 3, now });

    // Same second every time: names get a counter that keeps them in order, so the
    // pruning still drops the oldest, never the one just made.
    assert.deepEqual(fs.readdirSync(tree.options.backupRoot).sort(), [
        '20261203-100000-03', '20261203-100000-04', '20261203-100000-05',
    ]);
});

test('deploy refuses to write through a link in place of the installed folder', (t) => {
    const tree = tempTree(t);
    // Say, a junction to a development checkout: emptying it would empty the checkout.
    tree.write('checkout/manifest.json', JSON.stringify({ Version: 'dev' }));
    tree.write('checkout/notes.txt', 'work in progress');
    const checkout = path.join(tree.root, 'checkout');
    fs.symlinkSync(checkout, tree.installed, 'junction');

    assert.throws(() => deploy(tree.options), /is a link/);
    assert.equal(fs.readFileSync(path.join(checkout, 'notes.txt'), 'utf8'), 'work in progress', 'the linked folder is untouched');
    assert.equal(readVersion(checkout), 'dev');
    assert.equal(fs.existsSync(tree.options.backupRoot), false, 'no backup was started');
});

test('deploy refuses without a build or a plugins folder', (t) => {
    const tree = tempTree(t);
    assert.throws(() => deploy({ ...tree.options, buildDir: path.join(tree.root, 'nope') }), /npm run pack/);
    assert.throws(() => deploy({ ...tree.options, pluginsDir: path.join(tree.root, 'nope') }), /plugins folder not found/);
});

test('the plugins folder comes from --dir, then STREAMDOCK_PLUGINS_DIR, then APPDATA', () => {
    const appdata = path.join(os.tmpdir(), 'AppData');
    assert.deepEqual(
        pluginsDirCandidates({ argv: ['--dir', 'x'], env: { STREAMDOCK_PLUGINS_DIR: 'y', APPDATA: appdata } }),
        { explicit: true, dirs: [path.resolve('x')] },
    );
    assert.deepEqual(
        pluginsDirCandidates({ argv: [], env: { STREAMDOCK_PLUGINS_DIR: 'y', APPDATA: appdata } }),
        { explicit: true, dirs: [path.resolve('y')] },
    );
    assert.deepEqual(pluginsDirCandidates({ argv: [], env: { APPDATA: appdata } }), {
        explicit: false,
        dirs: [
            path.join(appdata, 'HotSpot', 'StreamDock', 'plugins'),
            path.join(appdata, 'HotSpot', 'Stream Dock AJAZZ', 'installedPlugins'),
        ],
    });
    assert.deepEqual(pluginsDirCandidates({ argv: [], env: {} }), { explicit: false, dirs: [] });
});
