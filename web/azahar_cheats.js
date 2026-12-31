/**
 * Azahar Web — Cheat Menu (azahar_cheats.js)
 * Keeps a list of Gateway cheats per game and, before a ROM boots, writes the
 * switched-on ones to the file the engine's cheat system reads
 * (<user dir>/cheats/<title id>.txt). The engine reads it only while loading,
 * so changes made during play need a page reload.
 */
(function () {
    'use strict';

    const STORAGE = 'azahar-cheats-v2';
    const OLD_STORAGE = 'azahar-cheat-test-v1';
    const DIRECTORY = '/home/web_user/.local/share/azahar-emu/cheats';
    const TITLE_ID = /^[0-9A-F]{16}$/;

    const state = { showOnLoad: true, games: {} };
    let dialog = null;
    let els = {};
    let titleId = '';
    let editing = null;       // cheat being edited, {} for a new one, or null
    let finish = null;        // resolves prepare() while a game waits to boot
    let runningId = '';

    function store() {
        try { localStorage.setItem(STORAGE, JSON.stringify(state)); }
        catch (_) { /* Storage unavailable: keep the list for this page only. */ }
    }

    function restore() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE) || 'null');
            if (saved) {
                state.showOnLoad = saved.showOnLoad !== false;
                for (const [id, list] of Object.entries(saved.games || {})) {
                    if (TITLE_ID.test(id) && Array.isArray(list))
                        state.games[id] = list.filter(c => c && typeof c.name === 'string' && typeof c.code === 'string');
                }
                return;
            }
            // Carry over the single cheat from the earlier test panel.
            const old = JSON.parse(localStorage.getItem(OLD_STORAGE) || 'null');
            if (old && TITLE_ID.test(old.titleId) && old.code) {
                state.games[old.titleId] = [{ name: 'Test cheat', code: old.code, on: !!old.enabled }];
            }
        } catch (_) { /* Ignore malformed or unavailable storage. */ }
    }

    // Returns the cleaned code lines, or throws with a message for the user.
    function parse(code) {
        const lines = String(code).split('\n').map(line => line.trim()).filter(Boolean);
        if (!lines.length) throw new Error('Enter a cheat code.');
        lines.forEach((line, i) => {
            if (!/^[0-9A-F]{8}\s+[0-9A-F]{8}$/i.test(line))
                throw new Error(`Line ${i + 1} is not "XXXXXXXX YYYYYYYY": ${line}`);
        });
        return lines;
    }

    // Program ID from a decrypted or encrypted .3ds/.cci (NCSD) or .cxi/.app
    // (NCCH) header. Other formats return '' and the menu asks for it.
    function readTitleId(FS, path) {
        let stream;
        try {
            stream = FS.open(path, 'r');
            const read = (offset, length) => {
                const bytes = new Uint8Array(length);
                FS.read(stream, bytes, 0, length, offset);
                return bytes;
            };
            const text = bytes => String.fromCharCode(...bytes);
            const u32 = bytes => new DataView(bytes.buffer).getUint32(0, true);
            let ncch = 0;
            if (text(read(0x100, 4)) === 'NCSD') ncch = u32(read(0x120, 4)) * 0x200;
            if (text(read(ncch + 0x100, 4)) !== 'NCCH') return '';
            const id = [...read(ncch + 0x118, 8)].reverse()
                .map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
            return TITLE_ID.test(id) ? id : '';
        } catch (_) {
            return '';
        } finally {
            if (stream) FS.close(stream);
        }
    }

    function write(FS, id, log) {
        const blocks = [];
        for (const cheat of state.games[id] || []) {
            if (!cheat.on) continue;
            try {
                const name = cheat.name.replace(/[\[\]\r\n]/g, ' ');
                blocks.push(`[${name}]\n*citra_enabled\n${parse(cheat.code).join('\n')}\n`);
            } catch (error) { log(`Cheat "${cheat.name}" skipped: ${error.message}`); }
        }
        const path = `${DIRECTORY}/${id}.txt`;
        FS.mkdirTree(DIRECTORY);
        if (blocks.length) FS.writeFile(path, blocks.join('\n'));
        else { try { FS.unlink(path); } catch (_) { /* Nothing to remove. */ } }
        log(`Cheats: ${blocks.length} active for ${id}.`);
    }

    function el(tag, props = {}, ...children) {
        const node = Object.assign(document.createElement(tag), props);
        node.append(...children);
        return node;
    }

    function button(className, text, onClick, label) {
        const node = el('button', { type: 'button', className, textContent: text });
        if (label) node.setAttribute('aria-label', label);
        node.addEventListener('click', onClick);
        return node;
    }

    function cheats() { return state.games[titleId] || []; }

    function openEditor(cheat) {
        editing = cheat;
        els.name.value = cheat.name || '';
        els.code.value = cheat.code || '';
        els.error.textContent = '';
        render();
        els.name.focus();
    }

    function saveEditor() {
        const name = els.name.value.trim();
        try {
            if (!name) throw new Error('Give the cheat a name.');
            parse(els.code.value);
        } catch (error) {
            els.error.textContent = error.message;
            return;
        }
        if (editing.name === undefined) {
            editing.on = false;
            (state.games[titleId] ||= []).push(editing);
        }
        editing.name = name;
        editing.code = els.code.value.trim();
        editing = null;
        store();
        render();
    }

    function removeEditing() {
        state.games[titleId] = cheats().filter(cheat => cheat !== editing);
        editing = null;
        store();
        render();
    }

    function row(cheat) {
        const toggle = el('input', { type: 'checkbox', className: 'cheat-switch', checked: !!cheat.on });
        toggle.setAttribute('aria-label', `Use ${cheat.name}`);
        toggle.addEventListener('change', () => { cheat.on = toggle.checked; store(); });
        return el('li', {},
            el('label', { className: 'cheat-pill' }, el('span', { textContent: cheat.name }), toggle),
            button('cheat-edit', '✎', () => openEditor(cheat), `Edit ${cheat.name}`));
    }

    function render() {
        const known = TITLE_ID.test(titleId);
        els.game.textContent = known ? `Game ${titleId}` : 'Enter this game\'s Title ID (16 digits)';
        els.idInput.hidden = els.idInput.dataset.detected === 'true';
        els.list.replaceChildren(...cheats().map(row));
        els.empty.hidden = !known || cheats().length > 0 || !!editing;
        els.add.disabled = !known || !!editing;
        els.editor.hidden = !editing;
        els.remove.hidden = !editing || editing.name === undefined;
        els.skip.textContent = finish ? 'Continue without cheats' : 'Close';
        els.note.textContent = finish ? 'Press ACTIVATE to start the game with the switched-on cheats.'
            : runningId ? 'A game is already loaded: reload the page to apply changes.'
                : 'These are saved and offered the next time this game loads.';
    }

    function close(activate) {
        editing = null;
        dialog.close();
        const done = finish;
        finish = null;
        done?.(activate);
    }

    function build() {
        els.game = el('p', { className: 'cheat-game' });
        els.idInput = el('input', { type: 'text', id: 'cheat-title-id', maxLength: 16, spellcheck: false,
            autocomplete: 'off', placeholder: '0004000000000000' });
        els.idInput.setAttribute('aria-label', 'Title ID');
        els.idInput.addEventListener('input', () => {
            titleId = els.idInput.value.trim().toUpperCase();
            editing = null;
            render();
        });
        const activate = button('cheat-activate', 'ACTIVATE', () => close(true));
        activate.id = 'cheat-activate';
        els.add = button('cheat-add', 'add', () => openEditor({}));
        els.add.id = 'cheat-add';
        els.list = el('ul', { className: 'cheat-list' });
        els.empty = el('p', { className: 'cheat-note', textContent: 'No cheats for this game yet. Press add.' });
        els.name = el('input', { type: 'text', id: 'cheat-name', maxLength: 60, placeholder: 'Cheat name' });
        els.name.setAttribute('aria-label', 'Cheat name');
        els.code = el('textarea', { id: 'cheat-code', rows: 6, spellcheck: false, placeholder: '08C6A69C 0098967F' });
        els.code.setAttribute('aria-label', 'Gateway code');
        els.error = el('p', { className: 'cheat-error' });
        els.remove = button('cheat-add', 'delete', removeEditing);
        const save = button('cheat-activate', 'save', saveEditor);
        save.id = 'cheat-save';
        els.editor = el('div', { className: 'cheat-editor' }, els.name, els.code, els.error,
            el('div', { className: 'cheat-actions' }, save,
                button('cheat-add', 'cancel', () => { editing = null; render(); }), els.remove));
        els.note = el('p', { className: 'cheat-note' });
        const skip = els.skip = button('cheat-skip', '', () => close(false));
        skip.id = 'cheat-skip';

        dialog = el('dialog', { id: 'cheat-menu', className: 'cheat-menu' },
            el('div', { className: 'cheat-header' }, el('h2', { textContent: 'Cheat Menu' }), activate, els.add),
            els.game, els.idInput, els.list, els.empty, els.editor, els.note, skip);
        dialog.addEventListener('cancel', event => { event.preventDefault(); close(false); });
        // The core cancels keys that reach window, which would stop typing here.
        for (const type of ['keydown', 'keypress', 'keyup']) {
            dialog.addEventListener(type, event => event.stopPropagation());
        }
        document.body.appendChild(dialog);
    }

    function open(id, detected) {
        if (!dialog) build();
        titleId = id;
        editing = null;
        els.idInput.value = id;
        els.idInput.dataset.detected = String(detected);
        render();
        if (!dialog.open) dialog.showModal();
    }

    // Called by azahar_ui.js before the core loads a title; waits for the menu.
    async function prepare(FS, romPath, log = () => {}) {
        // A split.html console has its own small frame; do not block it.
        if (document.documentElement.classList.contains('split-seat')) return;
        const detected = readTitleId(FS, romPath);
        let activate = true;
        if (state.showOnLoad) {
            activate = await new Promise(resolve => {
                finish = resolve;
                open(detected, !!detected);
            });
        }
        const id = detected || titleId;
        if (!TITLE_ID.test(id)) return;
        try {
            if (activate) write(FS, id, log);
            else { try { FS.unlink(`${DIRECTORY}/${id}.txt`); } catch (_) {} }
        } catch (error) {
            log(`Cheats not applied: ${error.message}`);
        }
    }

    function init() {
        restore();
        const toggle = document.getElementById('cheat-show-on-load');
        if (toggle) {
            toggle.checked = state.showOnLoad;
            toggle.addEventListener('change', () => { state.showOnLoad = toggle.checked; store(); });
        }
        document.getElementById('btn-cheats')?.addEventListener('click', () => open(runningId, !!runningId));
        window.addEventListener('azahar-title-changed', event => {
            const id = String(event.detail?.programId || '').toUpperCase();
            runningId = TITLE_ID.test(id) ? id : '';
        });
    }

    window.AzaharCheats = { prepare, readTitleId };
    init();
})();
