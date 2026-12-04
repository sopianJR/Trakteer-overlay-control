/**
 * Which server a button may send its credential to.
 *
 * Every request carries the creator's stream key (in the query string, for most widget
 * endpoints), so the `Server` setting decides who receives it:
 *
 *   - `https://` is accepted for any host.
 *   - plain `http://` only for a server on this machine or the local network, or a
 *     development name (`*.lab`, `*.test`, `*.local`, `*.localhost`). On any other host
 *     the key would cross the internet unencrypted, so the button refuses it.
 *   - an address with a user name or password in it (`https://ws.trakteer.id@other.host`)
 *     is refused: it reads like the official server but goes to `other.host`.
 *
 * Anything that is not the official server is allowed but flagged in the Property
 * Inspector, because a profile imported from someone else can carry a `Server` that
 * sends your key to them once you type it in.
 *
 * Loaded two ways, like endpoints.js: `require`d by the plugin, and `<script src>`'d by
 * the Property Inspector pages (as `window.TRAKTEER_SERVER`).
 */

'use strict';

// Scoped like endpoints.js: PI pages load classic scripts into one shared scope.
(function () {
const OFFICIAL_BASE_URL = 'https://ws.trakteer.id';
const DEFAULT_BASE_URL = OFFICIAL_BASE_URL;

/** Name suffixes that never resolve on the public internet; used for dev servers. */
const DEV_SUFFIXES = ['.lab', '.test', '.local', '.localhost'];

/** Strip a trailing slash so base + path never produces a double slash; add https:// when no scheme. */
function normalizeBaseUrl(baseUrl) {
    const raw = (typeof baseUrl === 'string' ? baseUrl : '').trim() || DEFAULT_BASE_URL;
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return withScheme.replace(/\/+$/, '');
}

/** 127.0.0.0/8, 10/8, 172.16/12, 192.168/16. */
function isPrivateIPv4(hostname) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
    if (!m) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * A host plain http may be used with: this machine, the local network, or a dev-only name.
 * @param {string} hostname as `URL#hostname` gives it (lower case; IPv6 in brackets)
 */
function isLocalHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    if (host === 'localhost' || DEV_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
    if (isPrivateIPv4(host)) return true;
    // IPv6 loopback and unique-local (fc00::/7: a first group of fcXX or fdXX).
    return host === '[::1]' || /^\[f[cd][0-9a-f]{2}:/.test(host);
}

/**
 * Check a `Server` setting before anything is sent to it.
 * @param {unknown} baseUrl
 * @returns {{ ok: true, url: string, host: string, official: boolean, local: boolean }
 *          | { ok: false, error: string }} `error` is short enough for a key title
 */
function checkBaseUrl(baseUrl) {
    const url = normalizeBaseUrl(baseUrl);
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return { ok: false, error: 'invalid base URL' };
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
        return { ok: false, error: 'invalid base URL' };
    }
    const local = isLocalHost(parsed.hostname);
    if (parsed.protocol === 'http:' && !local) return { ok: false, error: 'use https' };
    const official = parsed.origin === OFFICIAL_BASE_URL && parsed.pathname === '/';
    return { ok: true, url, host: parsed.host, official, local };
}

/**
 * The Property Inspector's note under the Server field.
 * @param {unknown} baseUrl
 * @returns {string|null} null for the official server
 */
function serverWarning(baseUrl) {
    const checked = checkBaseUrl(baseUrl);
    if (!checked.ok) {
        return checked.error === 'use https'
            ? 'Plain http:// would send your stream key unencrypted, so the button refuses it. '
              + 'Use https://; http:// works only for a server on this computer or your local network.'
            : 'Not a usable server address; the button will refuse it.';
    }
    if (checked.official) return null;
    return `Not the official Trakteer server: your stream key is sent to ${checked.host}. `
        + 'Only keep this if you run that server yourself.';
}

const server = {
    OFFICIAL_BASE_URL,
    DEFAULT_BASE_URL,
    DEV_SUFFIXES,
    normalizeBaseUrl,
    isLocalHost,
    checkBaseUrl,
    serverWarning,
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = server;
} else if (typeof window !== 'undefined') {
    window.TRAKTEER_SERVER = server;
}
})();
