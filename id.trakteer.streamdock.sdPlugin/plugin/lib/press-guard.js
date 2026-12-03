/**
 * One press at a time per key.
 *
 * A key can be pressed again before its request has answered, or bounce: on hardware two
 * Gacha `spin` requests were seen 285 ms apart, the second refused with
 * `already_spinning`. A key is therefore busy from the press until its request answers,
 * and stays busy for a short cooldown after that; presses in that window are dropped.
 * Different keys never block each other.
 *
 * Pure bookkeeping, no I/O, so it is unit-tested with mocked timers.
 */

'use strict';

/** How long a key stays blocked after its request has answered. */
const PRESS_COOLDOWN_MS = 500;

/**
 * @param {number} [cooldownMs]
 * @returns {{
 *   tryAcquire: (context: string) => boolean,
 *   release: (context: string) => void,
 *   forget: (context: string) => void,
 *   isBusy: (context: string) => boolean,
 * }}
 */
function createPressGuard(cooldownMs = PRESS_COOLDOWN_MS) {
    /** contexts with a press in flight or cooling down */
    const busy = new Set();
    /** @type {Map<string, NodeJS.Timeout>} cooldown timers */
    const timers = new Map();

    function clear(context) {
        const timer = timers.get(context);
        if (timer) {
            clearTimeout(timer);
            timers.delete(context);
        }
    }

    return {
        /** Claim the key for one press; false while it is busy or cooling down. */
        tryAcquire(context) {
            if (busy.has(context)) return false;
            busy.add(context);
            return true;
        },

        /** The press has answered: free the key once the cooldown has passed. */
        release(context) {
            if (!busy.has(context)) return;
            clear(context);
            const timer = setTimeout(() => {
                timers.delete(context);
                busy.delete(context);
            }, cooldownMs);
            if (typeof timer.unref === 'function') timer.unref();
            timers.set(context, timer);
        },

        /** The key has gone (willDisappear): drop its state and any pending timer. */
        forget(context) {
            clear(context);
            busy.delete(context);
        },

        isBusy(context) {
            return busy.has(context);
        },
    };
}

module.exports = { PRESS_COOLDOWN_MS, createPressGuard };
