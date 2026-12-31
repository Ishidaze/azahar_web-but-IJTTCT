/**
 * Azahar Web — Cheat experiment (azahar_cheats.js)
 * Writes one Gateway cheat to the file the engine's own cheat system reads
 * (<user dir>/cheats/<title id>.txt) just before a ROM loads. The engine reads
 * it only at load time, so a change needs a page reload.
 */
(function () {
    'use strict';

    const STORAGE = 'azahar-cheat-test-v1';
    const DIRECTORY = '/home/web_user/.local/share/azahar-emu/cheats';
    const $ = id => document.getElementById(id);
    let writtenFor = '';

    function read() {
        return {
            enabled: $('cheat-enabled').checked,
            titleId: $('cheat-title-id').value.trim().toUpperCase(),
            code: $('cheat-code').value,
        };
    }

    // Returns the cleaned code lines, or throws with a message for the user.
    function parse(titleId, code) {
        if (!/^[0-9A-F]{16}$/.test(titleId)) throw new Error('Title ID must be 16 hex digits.');
        const lines = code.split('\n').map(line => line.trim()).filter(Boolean);
        if (!lines.length) throw new Error('Enter a cheat code.');
        lines.forEach((line, i) => {
            if (!/^[0-9A-F]{8}\s+[0-9A-F]{8}$/i.test(line))
                throw new Error(`Line ${i + 1} is not "XXXXXXXX YYYYYYYY": ${line}`);
        });
        return lines;
    }

    function show(text) { $('cheat-status').textContent = text; }

    // Called by azahar_ui.js right before the core loads a title.
    function apply(FS, log = () => {}) {
        writtenFor = '';
        const { enabled, titleId, code } = read();
        if (!enabled) return;
        try {
            const lines = parse(titleId, code);
            FS.mkdirTree(DIRECTORY);
            FS.writeFile(`${DIRECTORY}/${titleId}.txt`,
                `[Test cheat]\n*citra_enabled\n${lines.join('\n')}\n`);
            writtenFor = titleId;
            show(`Cheat file written for ${titleId}. Check the effect in the game.`);
            log(`Cheat test: wrote ${lines.length} line(s) for ${titleId}.`);
        } catch (error) {
            show(`Cheat not applied: ${error.message}`);
            log(`Cheat test: not applied: ${error.message}`);
        }
    }

    function save() {
        try { localStorage.setItem(STORAGE, JSON.stringify(read())); }
        catch (_) { /* Storage unavailable: keep the values for this page only. */ }
        const { enabled, titleId, code } = read();
        if (!enabled) return show('Off.');
        try {
            parse(titleId, code);
            show('Ready. It applies the next time a game is loaded (reload the page if one is running).');
        } catch (error) { show(error.message); }
    }

    function init() {
        if (!$('cheat-code')) return;
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE) || 'null');
            if (saved) {
                $('cheat-enabled').checked = !!saved.enabled;
                $('cheat-title-id').value = saved.titleId || '';
                $('cheat-code').value = saved.code || '';
            }
        } catch (_) { /* Ignore malformed or unavailable storage. */ }
        for (const id of ['cheat-enabled', 'cheat-title-id', 'cheat-code']) $(id).addEventListener('input', save);
        save();
        window.addEventListener('azahar-title-changed', event => {
            const running = String(event.detail?.programId || '').toUpperCase();
            if (writtenFor && running && running !== writtenFor)
                show(`Not applied: the running game is ${running}, the cheat is for ${writtenFor}.`);
        });
    }

    window.AzaharCheats = { apply };
    init();
})();
