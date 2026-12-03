/**
 * Build an install-ready copy of the plugin.
 *
 *   build/id.trakteer.streamdock.sdPlugin/       the runtime files plus production
 *                                                dependencies (plugin/node_modules)
 *   build/id.trakteer.streamdock.sdPlugin.zip    the same folder zipped, when the
 *                                                system tar can write zip files
 *
 * Copy the folder (or unzip the zip) into the Stream Dock plugins folder and restart
 * Stream Dock; `npm run deploy` does that for you. Logs, node_modules and other local
 * leftovers in the source folder never reach the build: dependencies are installed
 * fresh from plugin/package-lock.json with `npm ci --omit=dev`.
 *
 * Usage: node tools/pack.js [--skip-install] [--no-zip]
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_NAME = 'id.trakteer.streamdock.sdPlugin';
const SOURCE_DIR = path.join(ROOT, PLUGIN_NAME);
const BUILD_ROOT = path.join(ROOT, 'build');
const BUILD_DIR = path.join(BUILD_ROOT, PLUGIN_NAME);
const ZIP_PATH = path.join(BUILD_ROOT, `${PLUGIN_NAME}.zip`);

/** Top-level entries of the plugin folder that make up the plugin. */
const INCLUDE = ['manifest.json', 'plugin', 'propertyInspector', 'static'];

/** Folders that are local state, not plugin: installed fresh, or written at run time. */
const SKIP_DIRS = new Set(['node_modules', 'log']);
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db']);

/**
 * The files a build contains, relative to the plugin folder, with forward slashes.
 * @param {string} [sourceDir]
 * @returns {string[]} sorted
 */
function collectFiles(sourceDir = SOURCE_DIR) {
    const out = [];
    const walk = (relative) => {
        const full = path.join(sourceDir, relative);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) {
            for (const name of fs.readdirSync(full)) {
                if (SKIP_DIRS.has(name)) continue;
                walk(path.join(relative, name));
            }
            return;
        }
        const name = path.basename(relative);
        if (SKIP_FILES.has(name) || name.endsWith('.log')) return;
        out.push(relative.split(path.sep).join('/'));
    };
    for (const entry of INCLUDE) {
        if (fs.existsSync(path.join(sourceDir, entry))) walk(entry);
    }
    return out.sort();
}

/** Install production dependencies into the build's plugin/ folder. */
function installDependencies(pluginDir) {
    // shell: npm is npm.cmd on Windows, which Node only spawns through a shell.
    const result = spawnSync('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund', '--prefer-offline'], {
        cwd: pluginDir,
        stdio: 'inherit',
        shell: true,
    });
    if (result.status !== 0) {
        throw new Error(`npm ci failed in ${pluginDir} (exit ${result.status})`);
    }
}

/** The system tar that writes zip archives: bsdtar on Windows 10+ and macOS. */
function tarCommand() {
    if (process.platform === 'win32') {
        // Prefer Windows' own bsdtar over a GNU tar that Git for Windows may put first on PATH.
        const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
        if (fs.existsSync(system)) return system;
    }
    return 'tar';
}

/**
 * Zip the build folder. Returns the zip path, or null when this system's tar cannot
 * write zip files (GNU tar), in which case the folder build is still usable.
 */
function zipBuild() {
    fs.rmSync(ZIP_PATH, { force: true });
    const result = spawnSync(tarCommand(), ['-a', '-c', '-f', path.basename(ZIP_PATH), PLUGIN_NAME], {
        cwd: BUILD_ROOT,
        stdio: 'ignore',
    });
    const isZip = result.status === 0 && fs.existsSync(ZIP_PATH)
        && fs.readFileSync(ZIP_PATH).subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (!isZip) {
        fs.rmSync(ZIP_PATH, { force: true });
        return null;
    }
    return ZIP_PATH;
}

/**
 * Build the plugin into build/.
 * @param {object} [options]
 * @param {boolean} [options.install] install production dependencies (default true)
 * @param {boolean} [options.zip] also write the zip (default true)
 * @returns {{ buildDir: string, zipPath: string|null, files: string[], version: string }}
 */
function pack({ install = true, zip = true } = {}) {
    const files = collectFiles();
    fs.rmSync(BUILD_DIR, { recursive: true, force: true });
    for (const file of files) {
        const to = path.join(BUILD_DIR, file);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(path.join(SOURCE_DIR, file), to);
    }
    if (install) installDependencies(path.join(BUILD_DIR, 'plugin'));
    const zipPath = zip ? zipBuild() : null;
    const { Version: version } = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'manifest.json'), 'utf8'));
    return { buildDir: BUILD_DIR, zipPath, files, version };
}

if (require.main === module) {
    try {
        const result = pack({
            install: !process.argv.includes('--skip-install'),
            zip: !process.argv.includes('--no-zip'),
        });
        console.log(`\nbuilt ${PLUGIN_NAME} ${result.version} (${result.files.length} files)`);
        console.log(`  folder  ${path.relative(ROOT, result.buildDir)}`);
        if (result.zipPath) console.log(`  zip     ${path.relative(ROOT, result.zipPath)}`);
        else if (!process.argv.includes('--no-zip')) console.log('  zip     skipped: this system\'s tar cannot write zip files');
    } catch (err) {
        console.error(`pack failed: ${err.message}`);
        process.exit(1);
    }
}

module.exports = { PLUGIN_NAME, SOURCE_DIR, BUILD_ROOT, BUILD_DIR, ZIP_PATH, collectFiles, pack };
