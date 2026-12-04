/**
 * Shared Property Inspector helpers.
 *
 * The SDK's action.js exposes `$settings` (a Proxy that persists on write) only
 * after the first didReceiveSettings. Everything here waits for that, then binds
 * plain inputs to setting keys — no framework, no two-way magic beyond one listener.
 */

/**
 * Bind a set of fields to $settings.
 *
 * @param {Array<{ id: string, key: string, default?: any, type?: 'number' }>} fields
 * @param {(settings: object) => void} [onChange] called after any field is written
 * @returns {{ apply: (settings: object) => void }}
 */
function bindFields(fields, onChange) {
    const apply = (settings) => {
        for (const field of fields) {
            const el = document.getElementById(field.id);
            if (!el) continue;
            const stored = settings[field.key];
            el.value = stored === undefined || stored === null ? (field.default ?? '') : stored;
        }
        if (onChange) onChange(settings);
    };

    for (const field of fields) {
        const el = document.getElementById(field.id);
        if (!el) continue;
        const handler = () => {
            if (typeof $settings === 'undefined' || !$settings) return;
            $settings[field.key] = field.type === 'number' ? Number(el.value) : el.value;
            if (onChange) onChange($settings);
        };
        el.addEventListener('change', handler);
        if (el.tagName === 'INPUT') el.addEventListener('input', debounceLocal(handler, 400));
    }

    return { apply };
}

/** Small local debounce: common.js's $.debounce is bound to WebSocket.saveData. */
function debounceLocal(fn, delay) {
    let timer = null;
    return function (...args) {
        clearTimeout(timer);
        timer = setTimeout(() => fn.apply(this, args), delay);
    };
}

/**
 * Replace a <select>'s options.
 * @param {string} id select element id
 * @param {Array<{ id: string, label: string }>} items
 * @param {string} [selected] value to keep selected when still present
 */
function fillSelect(id, items, selected) {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = '';
    for (const item of items) {
        const option = document.createElement('option');
        option.value = item.id;
        option.textContent = item.label;
        el.appendChild(option);
    }
    if (selected && items.some((i) => i.id === selected)) {
        el.value = selected;
    }
}

/**
 * Fill the icon <select>: "Auto" first (empty value, the icon follows the action), then
 * every icon the plugin ships.
 * @param {string} id select element id
 * @param {Array<{ id: string, label: string }>} choices the registry's ICON_CHOICES
 */
function fillIconSelect(id, choices) {
    fillSelect(id, [{ id: '', label: 'Auto' }, ...choices]);
}

/** Show or hide a row by element id. */
function toggleRow(id, visible) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !visible);
}

/**
 * Keep the note under the Server field current (plugin/lib/server-url.js decides the text):
 * hidden for the official server, a warning for any other, and a refusal for plain http to
 * a public host. A profile imported from someone else can point Server anywhere, and the
 * stream key typed into it goes there.
 * @param {string} [inputId]
 * @param {string} [warningId]
 * @returns {{ refresh: () => void }} call refresh after filling the field from settings
 */
function bindServerWarning(inputId = 'baseUrl', warningId = 'server-warning') {
    const input = document.getElementById(inputId);
    const warning = document.getElementById(warningId);
    if (!input || !warning) return { refresh() { } };
    const refresh = () => {
        const text = window.TRAKTEER_SERVER.serverWarning(input.value) || '';
        warning.textContent = text;
        warning.classList.toggle('hidden', !text);
    };
    input.addEventListener('input', refresh);
    input.addEventListener('change', refresh);
    return { refresh };
}
