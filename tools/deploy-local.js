/**
 * Install the build from tools/pack.js into this computer's Stream Dock.
 *
 * Steps:
 *   1. find the Stream Dock plugins folder (see pluginsDirCandidates)
 *   2. back the installed copy up to build/backups/<time>/ — outside the plugins folder,
 *      so Stream Dock never loads a second copy with the same UUID; the last 3 are kept
 *   3. empty the installed folder except log/, then copy the build into it
 *
 * When the installed "folder" is a symlink or junction, nothing is touched: emptying it
 * would empty whatever it points at.
 *
 * Restart Stream Dock afterwards so it loads the new files. To roll back, copy the
 * backup folder back in the same way.
 *
 * Usage: npm run deploy                     (packs first)
 *        npm run deploy -- --dir <plugins folder>
 *        STREAMDOCK_PLUGINS_DIR=<plugins folder> npm run deploy
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { PLUGIN_NAME, BUILD_ROOT, BUILD_DIR } = require('./pack');

const BACKUP_ROOT = path.join(BUILD_ROOT, 'backups');
const KEEP_BACKUPS = 3;

/**
 * Where Stream Dock keeps its plugins, in the order they are tried.
 * An explicit folder (--dir, then STREAMDOCK_PLUGINS_DIR) is the only candidate when given.
 * @param {object} [options]
 * @param {string[]} [options.argv]
 * @param {object} [options.env]
 * @returns {{ explicit: boolean, dirs: string[] }}
 */
function pluginsDirCandidates({ argv = process.argv.slice(2), env = process.env } = {}) {
    const flag = argv.indexOf('--dir');
    if (flag !== -1 && argv[flag + 1]) return { explicit: true, dirs: [path.resolve(argv[flag + 1])] };
    if (env.STREAMDOCK_PLUGINS_DIR) return { explicit: true, dirs: [path.resolve(env.STREAMDOCK_PLUGINS_DIR)] };

    const dirs = [];
    if (env.APPDATA) {
        // docs/device-compatibility.md: the Mirabox/HotSpot app and the AJAZZ build.
        dirs.push(path.join(env.APPDATA, 'HotSpot', 'StreamDock', 'plugins'));
        dirs.push(path.join(env.APPDATA, 'HotSpot', 'Stream Dock AJAZZ', 'installedPlugins'));
    }
    return { explicit: false, dirs };
}

/** @returns {string|null} the first candidate folder that exists */
function findPluginsDir(options) {
    return pluginsDirCandidates(options).dirs.find((dir) => fs.existsSync(dir)) || null;
}

/** @returns {string|null} the manifest Version in a plugin folder, if any */
function readVersion(pluginDir) {
    try {
        return JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8')).Version || null;
    } catch {
        return null;
    }
}

/** 2026-12-03T10:25:09 → 20261203-102509, so backups sort by name. */
function stamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-`
        + `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * A backup folder name that is not taken yet and sorts after every earlier one:
 * the timestamp, then -02, -03… within the same second.
 */
function freeBackupDir(backupRoot, date) {
    const base = stamp(date);
    const existing = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot) : [];
    let highest = 0;
    for (const name of existing) {
        if (name === base) highest = Math.max(highest, 1);
        const counter = name.startsWith(`${base}-`) ? name.slice(base.length + 1) : '';
        if (/^\d+$/.test(counter)) highest = Math.max(highest, Number(counter));
    }
    const name = highest === 0 ? base : `${base}-${String(highest + 1).padStart(2, '0')}`;
    return path.join(backupRoot, name);
}

/** Keep the newest `keep` backups, by name. */
function pruneBackups(backupRoot, keep) {
    if (!fs.existsSync(backupRoot)) return;
    const names = fs.readdirSync(backupRoot)
        .filter((name) => fs.statSync(path.join(backupRoot, name)).isDirectory())
        .sort();
    for (const name of names.slice(0, Math.max(0, names.length - keep))) {
        fs.rmSync(path.join(backupRoot, name), { recursive: true, force: true });
    }
}

/**
 * Copy the build into the plugins folder.
 * @param {object} options
 * @param {string} options.pluginsDir Stream Dock's plugins folder
 * @param {string} [options.buildDir] the packed plugin folder
 * @param {string} [options.backupRoot]
 * @param {number} [options.keepBackups]
 * @param {Date} [options.now]
 * @returns {{ target: string, backup: string|null, oldVersion: string|null, newVersion: string|null }}
 */
function deploy({ pluginsDir, buildDir = BUILD_DIR, backupRoot = BACKUP_ROOT, keepBackups = KEEP_BACKUPS, now = new Date() }) {
    if (!fs.existsSync(path.join(buildDir, 'manifest.json'))) {
        throw new Error(`no build at ${buildDir}; run "npm run pack" first`);
    }
    if (!fs.existsSync(pluginsDir)) throw new Error(`plugins folder not found: ${pluginsDir}`);

    const target = path.join(pluginsDir, PLUGIN_NAME);
    // A symlink or junction (say, to a development checkout) would be emptied through the
    // link, and its "backup" would be just another link to the folder being emptied.
    const existing = fs.lstatSync(target, { throwIfNoEntry: false });
    if (existing && existing.isSymbolicLink()) {
        throw new Error(`${target} is a link (symlink or junction), not a folder; deploy will not write through it.`
            + ` Remove the link, or copy build/${PLUGIN_NAME} by hand.`);
    }
    const oldVersion = readVersion(target);
    let backup = null;

    if (fs.existsSync(target)) {
        backup = path.join(freeBackupDir(backupRoot, now), PLUGIN_NAME);
        fs.cpSync(target, backup, { recursive: true });
        // Keep the log folder: it is the plugin's own history, not part of the build.
        for (const name of fs.readdirSync(target)) {
            if (name === 'log') continue;
            fs.rmSync(path.join(target, name), { recursive: true, force: true });
        }
    } else {
        fs.mkdirSync(target, { recursive: true });
    }

    fs.cpSync(buildDir, target, { recursive: true });
    pruneBackups(backupRoot, keepBackups);

    return { target, backup, oldVersion, newVersion: readVersion(target) };
}

if (require.main === module) {
    const pluginsDir = findPluginsDir();
    if (!pluginsDir) {
        const { explicit, dirs } = pluginsDirCandidates();
        console.error(explicit
            ? `plugins folder not found: ${dirs[0]}`
            : `Stream Dock plugins folder not found. Looked in:\n${dirs.map((d) => `  ${d}`).join('\n') || '  (APPDATA is not set)'}\n`
              + 'Pass it with: npm run deploy -- --dir "<plugins folder>"');
        process.exit(1);
    }
    try {
        const result = deploy({ pluginsDir });
        console.log(`\ninstalled ${PLUGIN_NAME} ${result.oldVersion || '(new)'} -> ${result.newVersion}`);
        console.log(`  into    ${result.target}`);
        if (result.backup) console.log(`  backup  ${result.backup}`);
        console.log('\nRestart Stream Dock to load it.');
    } catch (err) {
        console.error(`deploy failed: ${err.message}`);
        // File-system errors (a locked file, a busy folder) are what a running Stream Dock causes.
        if (err.code) {
            console.error('If Stream Dock is running, close it and run "npm run deploy" again.'
                + ' The backup in build/backups/ is intact.');
        }
        process.exit(1);
    }
}

module.exports = { BACKUP_ROOT, KEEP_BACKUPS, pluginsDirCandidates, findPluginsDir, readVersion, deploy };
