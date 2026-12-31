/**
 * Azahar Web — Input reference (azahar_input.js)
 * Documents the keyboard bindings the native core reads (the SDL frontend's
 * default Controls profile), shows them in the keymap menu, and drives the
 * same bindings from gamepads through the browser Gamepad API. Other input
 * sources (the on-screen touch controls) hold keys through setSourceCodes.
 */

(function () {
    'use strict';

    // Keep in sync with default_buttons / default_analogs in the engine's
    // src/citra_sdl/config.cpp. `code` is the DOM KeyboardEvent.code SDL
    // translates to that scancode.
    const KEYMAP = [
        { group: 'Face buttons', control: 'A', key: 'A', code: 'KeyA', keyCode: 65,
          pad: { button: 1 }, padLabel: 'Right face button (B on Xbox, A on Switch)' },
        { group: 'Face buttons', control: 'B', key: 'S', code: 'KeyS', keyCode: 83,
          pad: { button: 0 }, padLabel: 'Bottom face button (A on Xbox, B on Switch)' },
        { group: 'Face buttons', control: 'X', key: 'Z', code: 'KeyZ', keyCode: 90,
          pad: { button: 3 }, padLabel: 'Top face button (Y on Xbox, X on Switch)' },
        { group: 'Face buttons', control: 'Y', key: 'X', code: 'KeyX', keyCode: 88,
          pad: { button: 2 }, padLabel: 'Left face button (X on Xbox, Y on Switch)' },
        { group: 'D-pad', control: 'Up', key: 'T', code: 'KeyT', keyCode: 84,
          pad: { button: 12 }, padLabel: 'D-pad up' },
        { group: 'D-pad', control: 'Down', key: 'G', code: 'KeyG', keyCode: 71,
          pad: { button: 13 }, padLabel: 'D-pad down' },
        { group: 'D-pad', control: 'Left', key: 'F', code: 'KeyF', keyCode: 70,
          pad: { button: 14 }, padLabel: 'D-pad left' },
        { group: 'D-pad', control: 'Right', key: 'H', code: 'KeyH', keyCode: 72,
          pad: { button: 15 }, padLabel: 'D-pad right' },
        { group: 'Shoulders', control: 'L', key: 'Q', code: 'KeyQ', keyCode: 81,
          pad: { button: 4 }, padLabel: 'Left bumper' },
        { group: 'Shoulders', control: 'R', key: 'W', code: 'KeyW', keyCode: 87,
          pad: { button: 5 }, padLabel: 'Right bumper' },
        { group: 'Shoulders', control: 'ZL', key: '1', code: 'Digit1', keyCode: 49,
          pad: { button: 6 }, padLabel: 'Left trigger' },
        { group: 'Shoulders', control: 'ZR', key: '2', code: 'Digit2', keyCode: 50,
          pad: { button: 7 }, padLabel: 'Right trigger' },
        { group: 'System', control: 'Start', key: 'M', code: 'KeyM', keyCode: 77,
          pad: { button: 9 }, padLabel: 'Start / Menu / +' },
        { group: 'System', control: 'Select', key: 'N', code: 'KeyN', keyCode: 78,
          pad: { button: 8 }, padLabel: 'Back / View / −' },
        { group: 'System', control: 'Home', key: 'B', code: 'KeyB', keyCode: 66,
          pad: { button: 16 }, padLabel: 'Guide / Home' },
        { group: 'System', control: 'Debug', key: 'O', code: 'KeyO', keyCode: 79 },
        { group: 'System', control: 'GPIO14', key: 'P', code: 'KeyP', keyCode: 80 },
        { group: 'Circle Pad', control: 'Up', key: '↑', code: 'ArrowUp', keyCode: 38,
          pad: { axis: 1, direction: -1 }, padLabel: 'Left stick up' },
        { group: 'Circle Pad', control: 'Down', key: '↓', code: 'ArrowDown', keyCode: 40,
          pad: { axis: 1, direction: 1 }, padLabel: 'Left stick down' },
        { group: 'Circle Pad', control: 'Left', key: '←', code: 'ArrowLeft', keyCode: 37,
          pad: { axis: 0, direction: -1 }, padLabel: 'Left stick left' },
        { group: 'Circle Pad', control: 'Right', key: '→', code: 'ArrowRight', keyCode: 39,
          pad: { axis: 0, direction: 1 }, padLabel: 'Left stick right' },
        { group: 'Circle Pad', control: 'Half tilt (hold)', key: 'D', code: 'KeyD', keyCode: 68,
          pad: { halfTilt: true }, padLabel: 'Left stick, partly tilted' },
        { group: 'C-Stick', control: 'Up', key: 'I', code: 'KeyI', keyCode: 73,
          pad: { axis: 3, direction: -1 }, padLabel: 'Right stick up' },
        { group: 'C-Stick', control: 'Down', key: 'K', code: 'KeyK', keyCode: 75,
          pad: { axis: 3, direction: 1 }, padLabel: 'Right stick down' },
        { group: 'C-Stick', control: 'Left', key: 'J', code: 'KeyJ', keyCode: 74,
          pad: { axis: 2, direction: -1 }, padLabel: 'Right stick left' },
        { group: 'C-Stick', control: 'Right', key: 'L', code: 'KeyL', keyCode: 76,
          pad: { axis: 2, direction: 1 }, padLabel: 'Right stick right' },
        { group: 'Touch screen', control: 'Tap / drag', key: 'Mouse on bottom screen' }
    ];

    // Standard-mapping thresholds. A stick counts as pushed past the dead
    // zone; below full tilt the Circle Pad modifier gives a half-strength push.
    const STICK_DEAD_ZONE = 0.3;
    const STICK_FULL_TILT = 0.75;
    const TRIGGER_THRESHOLD = 0.5;

    let dialogEl = null;
    const padStatusEls = [];
    let pollHandle = null;
    const pressedCodes = new Set();
    // Keys each input source (gamepads, on-screen controls) currently holds.
    // A key stays down while any source holds it.
    const sourceCodes = new Map();
    let lastPadCount = -1;

    // User keyboard bindings are stored separately from the native SDL defaults.
    // The emulator continues to receive the default scancodes; only physical
    // keyboard input is translated, so Gamepad and touch input remain stable.
    const KEYBIND_STORAGE = 'azahar-keybindings-v1';
    const keybindState = { global: {}, games: {} };
    let currentProgramId = '';
    let selectedProfile = 'global';
    let captureControl = null;
    let captureNotice = '';
    // Physical key held -> native code it pressed, so a release always matches
    // its press even if the bindings changed in between.
    const keyboardHeld = new Map();

    function validCode(code) {
        return typeof code === 'string' && code.length > 0 && code.length <= 32 &&
            code !== 'Unidentified';
    }

    function loadKeybindState() {
        try {
            const saved = JSON.parse(localStorage.getItem(KEYBIND_STORAGE) || 'null');
            if (!saved || typeof saved !== 'object') return;
            if (saved.global && typeof saved.global === 'object') {
                for (const [control, code] of Object.entries(saved.global)) {
                    if (KEYMAP.some(e => `${e.group}:${e.control}` === control) && validCode(code))
                        keybindState.global[control] = code;
                }
            }
            if (saved.games && typeof saved.games === 'object') {
                for (const [id, bindings] of Object.entries(saved.games)) {
                    if (!/^[0-9A-F]{16}$/i.test(id) || !bindings || typeof bindings !== 'object') continue;
                    keybindState.games[id.toUpperCase()] = {};
                    for (const [control, code] of Object.entries(bindings)) {
                        if (KEYMAP.some(e => `${e.group}:${e.control}` === control) && validCode(code))
                            keybindState.games[id.toUpperCase()][control] = code;
                    }
                }
            }
        } catch (_) {
            // Ignore malformed or unavailable browser storage.
        }
    }

    function saveKeybindState() {
        try { localStorage.setItem(KEYBIND_STORAGE, JSON.stringify(keybindState)); }
        catch (_) { /* Private browsing or quota restrictions: keep session settings. */ }
    }

    function controlId(entry) { return `${entry.group}:${entry.control}`; }

    // Control -> physical key. Each override swaps with whichever control holds
    // that key, so two controls can never end up on the same key (this also
    // repairs duplicates saved by an earlier version).
    function applyOverrides(map, overrides) {
        for (const [id, code] of Object.entries(overrides || {})) {
            const other = Object.keys(map).find(key => map[key] === code);
            if (other) map[other] = map[id];
            map[id] = code;
        }
        return map;
    }

    function globalMap() {
        const defaults = {};
        for (const entry of KEYMAP) if (entry.code) defaults[controlId(entry)] = entry.code;
        return applyOverrides(defaults, keybindState.global);
    }

    // What the running game reads: its own overrides on top of the global ones,
    // whichever profile the menu happens to be showing.
    function activeMap() {
        return applyOverrides(globalMap(), keybindState.games[currentProgramId]);
    }

    function editingGame() { return selectedProfile === 'game' && !!currentProgramId; }

    function shownMap() { return editingGame() ? activeMap() : globalMap(); }

    function effectiveCode(entry) {
        return shownMap()[controlId(entry)] || '';
    }

    function releaseKeyboard() {
        keyboardHeld.clear();
        setSourceCodes('keyboard', []);
    }

    function codeLabel(code) {
        const labels = { Space: 'Space', Escape: 'Esc', Backspace: 'Backspace', Tab: 'Tab',
            Enter: 'Enter', CapsLock: 'Caps Lock', ContextMenu: 'Menu', PrintScreen: 'Print Screen',
            ScrollLock: 'Scroll Lock', Pause: 'Pause', Insert: 'Insert', Delete: 'Delete',
            Home: 'Home', End: 'End', PageUp: 'Page Up', PageDown: 'Page Down',
            NumLock: 'Num Lock', NumpadAdd: 'Num +', NumpadSubtract: 'Num −',
            NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
            NumpadEnter: 'Num Enter', Backquote: '`', Minus: '-', Equal: '=',
            BracketLeft: '[', BracketRight: ']', Backslash: '\\\\', Semicolon: ';',
            Quote: "'", Comma: ',', Period: '.', Slash: '/' };
        if (labels[code]) return labels[code];
        if (/^Key[A-Z]$/.test(code)) return code.slice(3);
        if (/^Digit[0-9]$/.test(code)) return code.slice(5);
        if (/^Numpad[0-9]$/.test(code)) return `Num ${code.slice(6)}`;
        if (/^Arrow/.test(code)) return code.slice(5);
        return code;
    }

    function setBinding(id, code) {
        if (!validCode(code) || !KEYMAP.some(e => e.code && controlId(e) === id)) return false;
        const map = shownMap();
        const other = Object.keys(map).find(key => key !== id && map[key] === code);
        captureNotice = other
            ? `${other.replace(':', ' / ')} now uses ${codeLabel(map[id])} (keys swapped).` : '';
        applyOverrides(map, { [id]: code });
        // Store only what differs from the layer below.
        const below = editingGame() ? globalMap() : Object.fromEntries(
            KEYMAP.filter(e => e.code).map(e => [controlId(e), e.code]));
        const changed = Object.fromEntries(Object.entries(map).filter(([key, value]) => below[key] !== value));
        if (editingGame()) keybindState.games[currentProgramId] = changed;
        else keybindState.global = changed;
        releaseKeyboard();
        saveKeybindState();
        renderKeymapBindings();
        return true;
    }

    function resetBindings() {
        if (editingGame()) delete keybindState.games[currentProgramId];
        else keybindState.global = {};
        captureNotice = '';
        releaseKeyboard();
        saveKeybindState();
        renderKeymapBindings();
    }

    function renderKeymapBindings() {
        if (!dialogEl) return;
        dialogEl.querySelectorAll('[data-control]').forEach(row => {
            const entry = KEYMAP.find(e => controlId(e) === row.dataset.control);
            const output = row.querySelector('.keymap-binding');
            if (entry && output) output.textContent = codeLabel(effectiveCode(entry));
        });
        const profile = dialogEl.querySelector('#keymap-profile');
        if (profile) {
            profile.textContent = selectedProfile === 'game' && currentProgramId
                ? `This game · ${currentProgramId}` : 'Global';
            profile.disabled = !currentProgramId;
        }
        const reset = dialogEl.querySelector('#keymap-reset');
        if (reset) reset.textContent = selectedProfile === 'game' && currentProgramId
            ? 'Reset game' : 'Reset global';
        const status = dialogEl.querySelector('#keymap-capture-status');
        if (status) status.textContent = captureControl
            ? `Press a key for ${captureControl.replace(':', ' / ')} (Esc cancels)`
            : captureNotice || 'Select Change beside a control to assign a key.';
    }

    function onPhysicalKey(event, down) {
        // Synthetic events from gamepad/touch are already in native key space.
        if (!event.isTrusted) return;
        // Release first: a key pressed in the game must not stick because focus
        // or the menu changed before it came up.
        if (!down && keyboardHeld.has(event.code)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            keyboardHeld.delete(event.code);
            setSourceCodes('keyboard', keyboardHeld.values());
            return;
        }
        if (event.isComposing || event.defaultPrevented) return;
        const target = event.target;
        if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
        // The dialog's close event arrives late; check the dialog itself.
        if (captureControl && !dialogEl?.open) captureControl = null;
        if (captureControl) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (down && !event.repeat) {
                const control = captureControl;
                if (event.code === 'Escape') { captureControl = null; captureNotice = ''; }
                else if (validCode(event.code)) {
                    captureControl = null;
                    setBinding(control, event.code);
                }
                renderKeymapBindings();
            }
            return;
        }
        if (dialogEl?.open) {
            // Keep menu keystrokes away from the game, but leave the browser's
            // own handling (Enter/Space on buttons, Tab, Escape) alone.
            event.stopImmediatePropagation();
            return;
        }
        const map = activeMap();
        const matched = KEYMAP.find(entry => entry.code && map[controlId(entry)] === event.code);
        const oldDefault = KEYMAP.some(entry => entry.code === event.code);
        if (!matched && !oldDefault) return;
        // Prevent the old default key and the new physical key from both reaching SDL.
        event.preventDefault();
        event.stopImmediatePropagation();
        if (matched && down) {
            keyboardHeld.set(event.code, matched.code);
            setSourceCodes('keyboard', keyboardHeld.values());
        }
    }

    function onTitleChanged(event) {
        const id = String(event.detail?.programId || '').toUpperCase();
        currentProgramId = /^[0-9A-F]{16}$/.test(id) ? id : '';
        // Show the game's own profile when it has one.
        selectedProfile = Object.keys(keybindState.games[currentProgramId] || {}).length ? 'game' : 'global';
        captureNotice = '';
        releaseKeyboard();
        renderKeymapBindings();
    }

    function entryByCode(code) {
        return KEYMAP.find(entry => entry.code === code);
    }

    // SDL reads keyboard input from window keydown/keyup events (keyCode and
    // code), so gamepad input is delivered as those same events.
    function sendKey(code, down) {
        const entry = entryByCode(code);
        if (!entry || pressedCodes.has(code) === down) return;
        if (down) pressedCodes.add(code);
        else pressedCodes.delete(code);
        window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {
            key: entry.key.length === 1 ? entry.key.toLowerCase() : entry.code,
            code: entry.code,
            keyCode: entry.keyCode,
            which: entry.keyCode,
            bubbles: true,
            cancelable: true
        }));
    }

    function syncKeys() {
        const wanted = new Set();
        for (const codes of sourceCodes.values()) {
            for (const code of codes) wanted.add(code);
        }
        for (const code of [...pressedCodes]) {
            if (!wanted.has(code)) sendKey(code, false);
        }
        for (const code of wanted) sendKey(code, true);
    }

    // Replaces the set of keys one source holds.
    function setSourceCodes(source, codes) {
        const next = new Set(codes);
        if (next.size) sourceCodes.set(source, next);
        else sourceCodes.delete(source);
        syncKeys();
    }

    function releaseAll() {
        sourceCodes.clear();
        syncKeys();
    }

    function connectedPads() {
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        return [...pads].filter(pad => pad && pad.connected);
    }

    function isButtonPressed(pad, index) {
        const button = pad.buttons[index];
        if (!button) return false;
        return button.pressed || button.value > TRIGGER_THRESHOLD;
    }

    // Desired key state for all connected pads (any pad may press a key).
    function readPadCodes(pads) {
        const codes = new Set();
        for (const pad of pads) {
            for (const entry of KEYMAP) {
                const binding = entry.pad;
                if (!binding) continue;
                if (binding.button !== undefined && isButtonPressed(pad, binding.button)) {
                    codes.add(entry.code);
                } else if (binding.axis !== undefined) {
                    const value = pad.axes[binding.axis] || 0;
                    if (value * binding.direction > STICK_DEAD_ZONE) codes.add(entry.code);
                }
            }
            const lx = pad.axes[0] || 0;
            const ly = pad.axes[1] || 0;
            const tilt = Math.hypot(lx, ly);
            if (tilt > STICK_DEAD_ZONE && tilt < STICK_FULL_TILT) codes.add(KEYMAP.find(entry => entry.pad?.halfTilt).code);
        }
        return codes;
    }

    function pollGamepads() {
        pollHandle = null;
        const pads = connectedPads();
        if (!pads.length) {
            setSourceCodes('gamepad', []);
            updatePadStatus();
            return;
        }
        setSourceCodes('gamepad', document.hidden ? [] : readPadCodes(pads));
        pollHandle = window.requestAnimationFrame(pollGamepads);
    }

    function startPolling() {
        updatePadStatus();
        if (pollHandle === null) pollHandle = window.requestAnimationFrame(pollGamepads);
    }

    function updatePadStatus() {
        const pads = connectedPads();
        const text = pads.length
            ? `🎮 ${pads.map(pad => pad.id.replace(/\s*\(.*$/, '') || 'Gamepad').join(', ')} connected`
            : '🎮 No gamepad connected — press a button on your controller to connect it.';
        for (const el of padStatusEls) el.textContent = text;
        if (pads.length !== lastPadCount) {
            lastPadCount = pads.length;
            window.dispatchEvent(new CustomEvent('azahar-gamepads-changed', {
                detail: { connected: pads.length }
            }));
        }
    }

    function createPadStatus() {
        const el = document.createElement('div');
        el.className = 'mode-help gamepad-status';
        el.setAttribute('aria-live', 'polite');
        padStatusEls.push(el);
        updatePadStatus();
        return el;
    }

    function buildDialog() {
        const dialog = document.createElement('dialog');
        dialog.id = 'keymap-dialog';
        dialog.className = 'keymap-dialog';
        dialog.setAttribute('aria-labelledby', 'keymap-title');

        const header = document.createElement('div');
        header.className = 'keymap-header';
        const title = document.createElement('h2');
        title.id = 'keymap-title';
        title.textContent = '⌨ Keymap';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'btn btn-secondary btn-sm keymap-close';
        close.textContent = '✕';
        close.setAttribute('aria-label', 'Close keymap');
        close.addEventListener('click', () => dialog.close());
        header.append(title, close);

        const table = document.createElement('table');
        table.className = 'keymap-table';
        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        for (const label of ['3DS control', 'Keyboard', 'Gamepad']) {
            const th = document.createElement('th');
            th.scope = 'col';
            th.textContent = label;
            headRow.appendChild(th);
        }
        thead.appendChild(headRow);

        const tbody = document.createElement('tbody');
        let lastGroup = null;
        for (const entry of KEYMAP) {
            if (entry.group !== lastGroup) {
                lastGroup = entry.group;
                const groupRow = document.createElement('tr');
                groupRow.className = 'keymap-group';
                const th = document.createElement('th');
                th.colSpan = 3;
                th.scope = 'rowgroup';
                th.textContent = entry.group;
                groupRow.appendChild(th);
                tbody.appendChild(groupRow);
            }
            const row = document.createElement('tr');
            row.dataset.control = `${entry.group}:${entry.control}`;
            const control = document.createElement('td');
            control.textContent = entry.control;
            const key = document.createElement('td');
            const kbd = document.createElement('kbd');
            kbd.className = 'keymap-binding';
            kbd.textContent = codeLabel(effectiveCode(entry));
            if (entry.code) {
                const change = document.createElement('button');
                change.type = 'button';
                change.className = 'btn btn-secondary btn-sm keymap-change';
                change.textContent = 'Change';
                change.addEventListener('click', () => {
                    captureControl = controlId(entry);
                    renderKeymapBindings();
                });
                key.append(kbd, change);
            } else {
                const unavailable = document.createElement('span');
                unavailable.className = 'mode-help';
                unavailable.textContent = 'Touch input';
                key.append(kbd, unavailable);
            }
            const pad = document.createElement('td');
            pad.className = 'keymap-pad';
            pad.textContent = entry.padLabel || '—';
            row.append(control, key, pad);
            tbody.appendChild(row);
        }
        table.append(thead, tbody);

        const note = document.createElement('p');
        note.className = 'mode-help';
        note.textContent = 'Keys are read while the page has focus. Click the game screen first if a text field is selected.';

        const tools = document.createElement('div');
        tools.className = 'keymap-tools';
        const profile = document.createElement('button');
        profile.type = 'button';
        profile.id = 'keymap-profile';
        profile.className = 'btn btn-secondary btn-sm';
        profile.addEventListener('click', () => {
            selectedProfile = selectedProfile === 'global' ? 'game' : 'global';
            captureNotice = '';
            renderKeymapBindings();
        });
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.id = 'keymap-reset';
        reset.className = 'btn btn-secondary btn-sm';
        reset.addEventListener('click', resetBindings);
        tools.append(profile, reset);

        const captureStatus = document.createElement('p');
        captureStatus.id = 'keymap-capture-status';
        captureStatus.className = 'mode-help';
        dialog.append(header, createPadStatus(), tools, captureStatus, table, note);
        // Clicking the backdrop closes the menu.
        dialog.addEventListener('click', event => {
            if (event.target === dialog) dialog.close();
        });
        // A menu closed mid-capture must not keep swallowing game keys.
        dialog.addEventListener('close', () => {
            captureControl = null;
            captureNotice = '';
            renderKeymapBindings();
        });
        // Keep keys pressed while reading the menu away from the game.
        dialog.addEventListener('keydown', event => {
            if (event.key !== 'Escape') event.stopPropagation();
        });
        document.body.appendChild(dialog);
        return dialog;
    }

    function openKeymap() {
        if (!dialogEl) dialogEl = buildDialog();
        releaseKeyboard();
        renderKeymapBindings();
        if (!dialogEl.open) dialogEl.showModal();
    }

    function closeKeymap() {
        dialogEl?.close();
    }

    function init() {
        // A console of split.html gets its controller from that page, which hands
        // each console its own; reading every pad here would let any pad play.
        if (document.documentElement.classList.contains('split-seat')) return;
        document.getElementById('btn-keymap')?.addEventListener('click', openKeymap);
        document.getElementById('btn-keymap')?.insertAdjacentElement('afterend', createPadStatus());
        window.addEventListener('gamepadconnected', startPolling);
        window.addEventListener('gamepaddisconnected', () => {
            updatePadStatus();
            if (!connectedPads().length) setSourceCodes('gamepad', []);
        });
        window.addEventListener('keydown', event => onPhysicalKey(event, true), true);
        window.addEventListener('keyup', event => onPhysicalKey(event, false), true);
        // The core cancels keypress, which is what presses a button on Enter, so
        // keep it from the core while the menu is open.
        window.addEventListener('keypress', event => {
            if (dialogEl?.open) event.stopImmediatePropagation();
        }, true);
        window.addEventListener('azahar-title-changed', onTitleChanged);
        loadKeybindState();
        window.addEventListener('blur', () => {
            keyboardHeld.clear();
            setSourceCodes('keyboard', []);
            releaseAll();
        });
        // Pads already connected before this page loaded report no event
        // until a button is pressed; pick up any that are already visible.
        if (connectedPads().length) startPolling();
    }

    window.AzaharInput = {
        KEYMAP,
        openKeymap,
        closeKeymap,
        setSourceCodes,
        // Keys one pad holds under the standard mapping.
        padCodes: pad => [...readPadCodes([pad])],
        hasGamepad: () => connectedPads().length > 0,
        getPressedCodes: () => [...pressedCodes],
        getBinding: id => {
            const entry = KEYMAP.find(e => controlId(e) === id);
            return entry ? effectiveCode(entry) : null;
        },
        setBinding,
        resetBindings,
        getProfile: () => selectedProfile
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
