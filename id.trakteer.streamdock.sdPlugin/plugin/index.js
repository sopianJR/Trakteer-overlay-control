/**
 * Trakteer StreamDock plugin — entry point.
 *
 * Actions:
 *   generic   — POST /api/controls/:action with token_id (play/pause/next/censor…)
 *   testalert — GET /api/overlay/alert-queue/test/:mediaType with a stream key
 *   <button>  — one per widget (WIDGET_BUTTONS in lib/endpoints.js): timer, goal, …
 *   widget    — legacy: every per-widget endpoint behind one button (stream_key based)
 *
 * All request building lives in lib/; this file only wires StreamDock events to it.
 * Each key also shows a Phosphor icon (lib/endpoints.js picks the name, lib/icons.js
 * supplies the PNG), set when the key appears and when its icon setting changes.
 * A key sends one request at a time (lib/press-guard.js). Credentials are read from
 * each action's own settings and never written to disk by this plugin.
 */

'use strict';

const path = require('node:path');

const { Plugins, Actions, log } = require('./utils/plugin');
const { DEFAULT_BASE_URL, buildBroadcastRequest, buildWidgetRequest, buildTestAlertRequest, sendRequest, redactUrl } = require('./lib/trakteer-api');
const {
    findAction, WIDGET_BUTTONS, buttonActions, findButtonAction,
    resolveWidgetIcon, resolveButtonIcon, resolveBroadcastIcon, resolveTestAlertIcon,
} = require('./lib/endpoints');
const { iconDataUri } = require('./lib/icons');
const { reportResult, clearTimer, setTitle } = require('./lib/feedback');
const { createPressGuard } = require('./lib/press-guard');
const { pruneLogs } = require('./lib/log-retention');

// The SDK logs to ./log relative to the working directory; drop the old days once.
const prunedLogs = pruneLogs(path.resolve('log'));
if (prunedLogs.length) log.info('logs-pruned', { count: prunedLogs.length });

const plugin = new Plugins('trakteer');

/** Resting label for a button: the user's own title wins, else the fallback. */
function restingLabel(settings, fallback) {
    return (settings && settings.label) || fallback || '';
}

/** Icon last sent to each key, so editing a label in the Property Inspector does not resend the image. */
const shownIcon = new Map();

/** Keys with a request in flight or cooling down. */
const guard = createPressGuard();

/**
 * Put an icon on a key.
 * @param {string} context action context
 * @param {string|null} name Phosphor icon name from one of the registry's resolve*Icon
 * @param {boolean} force send even when the key already shows it (a key that has just appeared)
 */
function applyIcon(context, name, force) {
    if (!force && shownIcon.get(context) === name) return;
    const uri = iconDataUri(name);
    if (!uri) {
        // Keep the manifest image rather than blank the key.
        log.warn('icon-missing', { icon: name });
        return;
    }
    shownIcon.set(context, name);
    plugin.setImage(context, uri);
}

/** Shared press handler: claim the key → build → send → report → cool down. */
async function press({ context, settings, build, label }) {
    if (!guard.tryAcquire(context)) {
        log.info('press-ignored', { reason: 'busy' });
        return;
    }
    try {
        const built = build();
        if (!built.ok) {
            log.error('build-failed', { error: built.error });
            reportResult(plugin, context, { ok: false, error: built.error }, label);
            return;
        }

        const result = await sendRequest(built.request, {
            timeoutMs: Number(settings.timeoutMs) || undefined,
        });

        // Log the verdict, never the credentials: redactUrl strips the token/stream_key
        // values that per-widget endpoints carry in the query string.
        log.info('control-request', {
            method: built.request.method,
            path: redactUrl(built.request.url),
            status: result.status,
            ok: result.ok,
            error: result.error,
        });

        reportResult(plugin, context, result, label);
    } finally {
        guard.release(context);
    }
}

/**
 * Build a StreamDock action. Every action shares these handlers; they differ only in
 * what a key's settings mean.
 *
 * @param {object} defaults the action's default settings
 * @param {(settings: object) => { label: string, icon: string|null }} describe
 *        the key's resting label and icon, plus anything `build` needs (computed once per event)
 * @param {(settings: object, view: object) => object} build the request, from one of
 *        lib/trakteer-api.js's builders
 */
function makeAction(defaults, describe, build) {
    const action = new Actions({
        default: defaults,
        _willAppear({ context }) {
            show(context, true);
        },
        _didReceiveSettings({ context }) {
            show(context, false);
        },
        _willDisappear({ context }) {
            clearTimer(context);
            shownIcon.delete(context);
            guard.forget(context);
        },
        keyUp({ context }) {
            const settings = action.data[context] || {};
            const view = describe(settings);
            press({ context, settings, label: view.label, build: () => build(settings, view) });
        },
    });

    function show(context, force) {
        const view = describe(action.data[context] || {});
        setTitle(plugin, context, view.label);
        applyIcon(context, view.icon, force);
    }

    return action;
}

// ── Action: generic broadcast ────────────────────────────────────────────────
plugin.generic = makeAction(
    { baseUrl: DEFAULT_BASE_URL, action: 'next', tokenId: '', label: '', icon: '' },
    (settings) => ({
        label: restingLabel(settings, settings.action),
        icon: resolveBroadcastIcon(settings.action, settings.icon),
    }),
    (settings) => buildBroadcastRequest({
        baseUrl: settings.baseUrl,
        action: settings.action,
        tokenId: settings.tokenId,
    }),
);

// ── Action: test alert ───────────────────────────────────────────────────────
// GET /api/overlay/alert-queue/test/:mediaType?token=<stream key> — the route the
// dashboard's own test buttons use. The previous POST /api/controls/newtip answered
// 200 but published a `newtip` type no overlay build handles, so nothing appeared
// in OBS. `streamKey` is preferred; `tokenId` is still read so buttons configured
// before this change keep working without being reconfigured.
plugin.testalert = makeAction(
    { baseUrl: DEFAULT_BASE_URL, media: 'notification', quantity: 1, streamKey: '', widgetType: 'alert-box', label: 'Test', icon: '' },
    (settings) => ({
        label: restingLabel(settings, 'Test'),
        icon: resolveTestAlertIcon(settings.media, settings.icon),
    }),
    (settings) => buildTestAlertRequest({
        baseUrl: settings.baseUrl,
        media: settings.media,
        streamKey: settings.streamKey || settings.tokenId,
        quantity: Math.max(1, parseInt(settings.quantity, 10) || 1),
        widgetType: settings.widgetType,
    }),
);

// ── Actions: per-widget control ──────────────────────────────────────────────

/** Prefer the user's label, else the registry label, else the raw action id. */
function widgetLabel(widget, settings) {
    if (settings.label) return settings.label;
    const descriptor = findAction(widget, settings.action);
    return (descriptor && descriptor.label) || settings.action || '';
}

/** Request for a widget action; `view.widget` is null when the action is unknown. */
function buildWidget(settings, view) {
    return buildWidgetRequest({
        baseUrl: settings.baseUrl,
        widget: view.widget,
        action: settings.action,
        streamKey: settings.streamKey,
        values: { amount: settings.amount, kind: settings.kind },
    });
}

const WIDGET_DEFAULTS = { baseUrl: DEFAULT_BASE_URL, streamKey: '', amount: '', kind: '', label: '', icon: '' };

// Legacy "Widget control": one button, the widget picked in the Property Inspector.
// Kept so keys configured before the per-widget buttons existed keep working.
plugin.widget = makeAction(
    { ...WIDGET_DEFAULTS, widget: 'alert-queue', action: 'play' },
    (settings) => ({
        widget: settings.widget,
        label: widgetLabel(settings.widget, settings),
        icon: resolveWidgetIcon(settings.widget, settings.action, settings.icon),
    }),
    buildWidget,
);

// One button per widget (UUID id.trakteer.streamdock.<button.id>). The widget comes from
// the button, never from settings.widget, so a stale value there cannot redirect a key.
for (const button of WIDGET_BUTTONS) {
    plugin[button.id] = makeAction(
        { ...WIDGET_DEFAULTS, action: buttonActions(button.id)[0].id },
        (settings) => {
            const hit = findButtonAction(button.id, settings.action);
            // An action this button does not offer: no widget, so the build fails early.
            const widget = hit ? hit.widget : null;
            return {
                widget,
                label: widgetLabel(widget, settings),
                icon: resolveButtonIcon(button.id, settings.action, settings.icon),
            };
        },
        buildWidget,
    );
}

module.exports = { plugin };
