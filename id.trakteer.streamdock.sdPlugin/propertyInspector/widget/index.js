/// <reference path="../utils/common.js" />
/// <reference path="../utils/action.js" />

const $local = false, $back = false, $dom = {
    main: $('.sdpi-wrapper')
};

// Reach the registry through its namespace object, never by re-declaring its names.
// endpoints.js is a classic script on this page, so a top-level `const WIDGETS` here
// used to collide with the one it declared and abort the page with a SyntaxError.
// `$endpoints` follows the `$`-prefixed convention common.js/action.js use for page
// singletons, so it cannot clash with a registry export.
const $endpoints = window.TRAKTEER_ENDPOINTS;

// This page serves two kinds of action:
//   - a per-widget button (UUID id.trakteer.streamdock.<button id>): the widget is fixed
//     by the button, so the Widget row is hidden and Action lists that button's actions;
//   - the legacy "Widget control" (UUID suffix `widget`): pick a widget, then an action.
// action.js sets `$action` to the UUID when the host connects, before any settings arrive.

const FIELDS = [
    { id: 'widget', key: 'widget', default: 'alert-queue' },
    { id: 'action', key: 'action', default: 'play' },
    { id: 'amount', key: 'amount', default: '' },
    { id: 'kind', key: 'kind', default: '' },
    { id: 'streamKey', key: 'streamKey', default: '' },
    { id: 'label', key: 'label', default: '' },
    { id: 'icon', key: 'icon', default: '' },
    { id: 'baseUrl', key: 'baseUrl', default: 'https://ws.trakteer.id' },
];

// Widget list is fixed; the action list follows the selected widget (or the button).
fillSelect('widget', Object.entries($endpoints.WIDGETS).map(([id, w]) => ({ id, label: w.label })));
fillIconSelect('icon', $endpoints.ICON_CHOICES);

/** The per-widget button this page was opened for, or null for the legacy action. */
function currentButton() {
    const uuid = typeof $action === 'string' ? $action : '';
    return $endpoints.findButton(uuid.split('.').pop());
}

/** Show the Widget row and section title that fit the action this page belongs to. */
function applyMode(button) {
    toggleRow('row-widget', !button);
    const title = document.getElementById('section-title');
    if (title) title.textContent = button ? button.label : 'Widget control';
}

/** Repopulate the action select and show only the extras the chosen action needs. */
function refreshDependentUi(settings) {
    const button = currentButton();
    let actions;
    if (button) {
        actions = $endpoints.buttonActions(button.id);
    } else {
        const widgetId = document.getElementById('widget').value || settings.widget;
        const widget = $endpoints.findWidget(widgetId);
        if (!widget) return;
        actions = widget.actions;
    }

    const actionSelect = document.getElementById('action');
    const wanted = settings.action || actionSelect.value;
    const stillValid = actions.some((a) => a.id === wanted);
    fillSelect('action', actions, stillValid ? wanted : actions[0].id);

    // A widget change usually invalidates the stored action; persist the fallback
    // so the plugin never holds an action the selected widget does not have.
    if (!stillValid && typeof $settings !== 'undefined' && $settings) {
        $settings.action = actions[0].id;
    }

    const descriptor = actions.find((a) => a.id === actionSelect.value) || {};
    const needs = descriptor.needs || [];
    toggleRow('row-amount', needs.includes('amount'));
    toggleRow('row-kind', needs.includes('kind'));

    const hint = document.getElementById('endpoint-hint');
    if (hint) {
        // The value actually sent: milestone "show" goes out as action=hide, for example.
        const wire = descriptor.action === undefined ? descriptor.id : descriptor.action;
        const path = descriptor.path ? descriptor.path.replace(':action', wire) : '';
        const field = descriptor.path && !descriptor.path.includes(':action') && descriptor.actionField && wire
            ? ` (${descriptor.actionField}=${wire})`
            : '';
        hint.textContent = path ? `${descriptor.method} ${path}${field}` : '';
    }
}

const binding = bindFields(FIELDS, refreshDependentUi);
const serverNote = bindServerWarning();

document.getElementById('widget').addEventListener('change', () => {
    refreshDependentUi(typeof $settings !== 'undefined' && $settings ? $settings : {});
});
document.getElementById('action').addEventListener('change', () => {
    refreshDependentUi(typeof $settings !== 'undefined' && $settings ? $settings : {});
});

const $propEvent = {
    didReceiveSettings({ settings }) {
        const s = settings || {};
        const button = currentButton();
        applyMode(button);
        if (!button) {
            // Fill the widget select first so the action list is built for the right widget.
            const widgetEl = document.getElementById('widget');
            if ($endpoints.findWidget(s.widget)) widgetEl.value = s.widget;
        }
        refreshDependentUi(s);
        // On a per-widget button the Widget row is hidden and never edited, so it is
        // never written to settings either; filling it with its default is harmless.
        binding.apply(s);
        refreshDependentUi(s);
        serverNote.refresh();
    },
    sendToPropertyInspector() { }
};
