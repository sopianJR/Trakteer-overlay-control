/**
 * Log retention.
 *
 * The vendored SDK (utils/plugin.js) writes one log4js file per day the plugin starts,
 * `./log/<year>.<month>.<day>.log` relative to the working directory, and never removes
 * any. This prunes the old ones once at start-up. Only files named like the SDK's are
 * touched, so nothing else a user puts in log/ is ever deleted.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** Keep this many days of logs. */
const LOG_MAX_AGE_DAYS = 14;

/** The SDK appender's file name: 2026.12.3.log */
const LOG_NAME_PATTERN = /^\d{4}\.\d{1,2}\.\d{1,2}\.log$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Delete SDK log files last written more than `maxAgeDays` ago.
 * Never throws: a missing folder or a locked file just means nothing (or less) is removed.
 *
 * @param {string} dir the log folder
 * @param {object} [options]
 * @param {number} [options.maxAgeDays]
 * @param {number} [options.now] current time in ms, for tests
 * @returns {string[]} names of the files removed
 */
function pruneLogs(dir, { maxAgeDays = LOG_MAX_AGE_DAYS, now = Date.now() } = {}) {
    const cutoff = now - maxAgeDays * DAY_MS;
    let names;
    try {
        names = fs.readdirSync(dir);
    } catch {
        return [];
    }

    const removed = [];
    for (const name of names) {
        if (!LOG_NAME_PATTERN.test(name)) continue;
        const file = path.join(dir, name);
        try {
            const stat = fs.statSync(file);
            if (!stat.isFile() || stat.mtimeMs >= cutoff) continue;
            fs.unlinkSync(file);
            removed.push(name);
        } catch {
            // in use or already gone: try again next start
        }
    }
    return removed;
}

module.exports = { LOG_MAX_AGE_DAYS, LOG_NAME_PATTERN, pruneLogs };
