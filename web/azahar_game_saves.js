/**
 * Azahar Web — In-game saves (azahar_game_saves.js)
 * The core writes a game's own save data into the in-memory filesystem, which
 * is lost on reload. This keeps a copy in IndexedDB: it is written back before
 * a ROM boots, and updated whenever the files change while playing. Each game
 * has three save slots, picked before boot, that can be downloaded and imported.
 *
 * A stored record is one save root of one slot:
 *   { path: key, game, slot, root, entries: [{path, data?}], savedAt }
 * Records written before slots existed have only path (= root) and count as slot 1.
 */
(function () {
    'use strict';

    const SDMC = '/home/web_user/.local/share/azahar-emu/sdmc/Nintendo 3DS';
    const DATABASE = 'azahar-ingame-saves';
    const STORE = 'saves';
    const CHECK_MS = 2000;
    const SLOTS = [1, 2, 3];
    const BACKUP_FORMAT = 'azahar-save-v1';
    const ROOT_PATTERN = /^[0-9a-f]{32}\/[0-9a-f]{32}\/(title\/[0-9a-f]{8}\/[0-9a-f]{8}\/data|extdata\/[0-9a-f]{8}\/[0-9a-f]{8})$/i;
    const SAVE_FILE = /^\/00000001\/[^/]+$/;

    let FS = null;
    let log = () => {};
    let database = null;
    const persisted = new Map();   // save root -> signature already stored
    const lastSeen = new Map();    // save root -> signature at the previous check
    let timer = null;
    let queue = Promise.resolve();
    let game = '';                 // title ID of the game being played, if known
    let slot = 1;
    const loaded = new Map();      // save root -> record key it was restored from

    function show(text) {
        const node = document.getElementById('ingame-save-status');
        if (node) node.textContent = text;
    }

    function request(req) {
        return new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async function openDatabase() {
        const open = indexedDB.open(DATABASE, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'path' });
        return request(open);
    }

    function list(path) {
        try { return FS.readdir(path).filter(name => name !== '.' && name !== '..'); }
        catch (_) { return []; }
    }

    // Every title's save data and extra data, as paths relative to SDMC:
    // <id0>/<id1>/title/<high>/<low>/data and <id0>/<id1>/extdata/<high>/<id>.
    function saveRoots() {
        const roots = [];
        for (const id0 of list(SDMC)) {
            for (const id1 of list(`${SDMC}/${id0}`)) {
                const base = `${id0}/${id1}`;
                for (const high of list(`${SDMC}/${base}/title`)) {
                    for (const low of list(`${SDMC}/${base}/title/${high}`)) {
                        const data = `${base}/title/${high}/${low}/data`;
                        if (list(`${SDMC}/${data}`).length) roots.push(data);
                    }
                }
                for (const high of list(`${SDMC}/${base}/extdata`)) {
                    for (const id of list(`${SDMC}/${base}/extdata/${high}`)) {
                        roots.push(`${base}/extdata/${high}/${id}`);
                    }
                }
            }
        }
        return roots;
    }

    // Everything under a save root: [relative path, stat] pairs.
    function walk(root, relative = '', out = []) {
        for (const name of list(`${SDMC}/${root}${relative}`)) {
            const path = `${relative}/${name}`;
            const stat = FS.stat(`${SDMC}/${root}${path}`);
            out.push([path, stat]);
            if (FS.isDir(stat.mode)) walk(root, path, out);
        }
        return out;
    }

    function signature(root) {
        return walk(root).map(([path, stat]) =>
            FS.isDir(stat.mode) ? path : `${path}:${stat.size}:${+stat.mtime}`).sort().join('|');
    }

    function snapshot(root) {
        return walk(root).map(([path, stat]) => FS.isDir(stat.mode)
            ? { path }
            : { path, data: FS.readFile(`${SDMC}/${root}${path}`).slice() });
    }

    function persist(root, current) {
        const owner = game || titleOf(root);
        const record = {
            path: loaded.get(root) || `${owner}:${slot}:${root}`,
            game: owner, slot, root, entries: snapshot(root), savedAt: Date.now(),
        };
        persisted.set(root, current);
        // One write at a time, in the order the snapshots were taken.
        queue = queue.then(async () => {
            const transaction = database.transaction(STORE, 'readwrite');
            transaction.objectStore(STORE).put(record);
            await new Promise((resolve, reject) => {
                transaction.oncomplete = resolve;
                transaction.onerror = transaction.onabort = () => reject(transaction.error);
            });
            show(`In-game save stored at ${new Date(record.savedAt).toLocaleTimeString()}${game ? ` (slot ${slot})` : ''}.`);
            log(`In-game save stored (${root.split('/').slice(2).join('/')}).`);
        }).catch(error => {
            persisted.delete(root);   // try again at the next check
            show(`Could not store the in-game save: ${error?.message || error}`);
        });
    }

    // Stores changed saves. Unless `now`, a change must hold still for one
    // interval first, so a save the game is halfway through writing is not kept.
    function check(now = false) {
        let dirty = false;
        if (!database) return dirty;
        try {
            for (const root of saveRoots()) {
                const current = signature(root);
                if (persisted.get(root) === current) continue;
                dirty = true;
                if (now || lastSeen.get(root) === current) persist(root, current);
                lastSeen.set(root, current);
            }
        } catch (error) {
            log(`In-game save check failed: ${error.message}`);
        }
        return dirty;
    }

    function titleOf(root) {
        const match = /\/title\/([0-9a-f]{8})\/([0-9a-f]{8})\/data$/i.exec(root);
        return match ? (match[1] + match[2]).toUpperCase() : '';
    }

    // Whether a pre-slot record belongs to a title: its save data, or the extra
    // data most titles name after their own ID.
    function belongs(root, id) {
        const extra = (parseInt(id.slice(8), 16) >>> 8).toString(16).padStart(8, '0');
        return titleOf(root) === id || root.toLowerCase().endsWith(`/extdata/00000000/${extra}`);
    }

    function write(transactionBody) {
        const transaction = database.transaction(STORE, 'readwrite');
        transactionBody(transaction.objectStore(STORE));
        return new Promise((resolve, reject) => {
            transaction.oncomplete = resolve;
            transaction.onerror = transaction.onabort = () => reject(transaction.error);
        });
    }

    const allRecords = () => request(database.transaction(STORE).objectStore(STORE).getAll());

    // Gives this game's pre-slot records their slot 1 form.
    async function migrate(id) {
        const old = (await allRecords()).filter(record => !record.root && belongs(record.path, id));
        if (!old.length) return;
        await write(store => {
            for (const record of old) {
                store.put({ path: `${id}:1:${record.path}`, game: id, slot: 1, root: record.path,
                    entries: record.entries, savedAt: record.savedAt });
                store.delete(record.path);
            }
        });
    }

    const slotRecords = async (id, number) =>
        (await allRecords()).filter(record => record.game === id && record.slot === number);

    // Writes the chosen slot into the filesystem. With no known title ID,
    // everything in slot 1 is restored.
    async function restore() {
        const all = await allRecords();
        // Slot 1 also takes pre-slot extra data kept under an ID that is not
        // the title's own.
        const records = game ? all.filter(record => (record.game === game && record.slot === slot) ||
            (slot === 1 && !record.root && !titleOf(record.path)))
            : all.filter(record => (record.slot || 1) === 1);
        for (const record of records) {
            const root = record.root || record.path;
            const base = `${SDMC}/${root}`;
            FS.mkdirTree(base);
            for (const entry of record.entries) {
                if (entry.data) {
                    FS.mkdirTree(`${base}${entry.path}`.replace(/\/[^/]*$/, ''));
                    FS.writeFile(`${base}${entry.path}`, entry.data);
                } else {
                    FS.mkdirTree(`${base}${entry.path}`);
                }
            }
            loaded.set(root, record.path);
            persisted.set(root, signature(root));
        }
        return records.length;
    }

    // ── Backup files ─────────────────────────────────────────────────
    function toBase64(bytes) {
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
    }

    const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

    function backup(id, records) {
        return JSON.stringify({ format: BACKUP_FORMAT, game: id, roots: records.map(record => ({
            root: record.root, savedAt: record.savedAt,
            entries: record.entries.map(e => e.data ? { path: e.path, data: toBase64(e.data) } : { path: e.path }),
        })) });
    }

    function readBackup(text, id) {
        const file = JSON.parse(text);
        if (file.game !== id) throw new Error(`This backup is for game ${file.game}.`);
        const safe = path => typeof path === 'string' && path.startsWith('/') &&
            !path.slice(1).split('/').some(part => !part || part === '.' || part === '..');
        if (!Array.isArray(file.roots) || !file.roots.length ||
            !file.roots.every(r => ROOT_PATTERN.test(r.root) && Array.isArray(r.entries) && r.entries.every(e => safe(e.path))))
            throw new Error('This backup file is damaged.');
        return file.roots.map(r => ({ root: r.root, savedAt: r.savedAt || Date.now(),
            entries: r.entries.map(e => e.data === undefined ? { path: e.path } : { path: e.path, data: fromBase64(e.data) }) }));
    }

    // The single save file of a slot (Pokémon's "main"), or null.
    function mainFile(records) {
        const data = records.find(record => titleOf(record.root));
        const files = data?.entries.filter(e => e.data && SAVE_FILE.test(e.path)) || [];
        return files.length === 1 ? { record: data, entry: files[0] } : null;
    }

    // Puts a chosen file into a slot: a backup from here, or a bare save file.
    async function importFile(id, number, file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const head = new TextDecoder().decode(bytes.subarray(0, 40));
        const current = await slotRecords(id, number);
        let records;
        if (head.includes(BACKUP_FORMAT)) {
            records = readBackup(new TextDecoder().decode(bytes), id);
        } else {
            // A bare file carries no format information, so it goes into an
            // existing save of this game in place of its file of the same size.
            let target = mainFile(current);
            for (const other of SLOTS) target ||= mainFile(await slotRecords(id, other));
            if (!target) throw new Error('Play this game and save once first, then import the file.');
            if (bytes.length !== target.entry.data.length)
                throw new Error(`Wrong size for this game's save (${bytes.length} bytes, expected ${target.entry.data.length}).`);
            const replaced = { ...target.record, savedAt: Date.now(),
                entries: target.record.entries.map(e => e === target.entry ? { path: e.path, data: bytes } : e) };
            records = [...current.filter(r => r.root !== replaced.root), replaced];
        }
        await write(store => {
            for (const record of current) store.delete(record.path);
            for (const record of records) {
                store.put({ path: `${id}:${number}:${record.root}`, game: id, slot: number, root: record.root,
                    entries: record.entries, savedAt: record.savedAt });
            }
        });
    }

    function download(name, data) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([data]));
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    // ── Slot picker ──────────────────────────────────────────────────
    function el(tag, props = {}, ...children) {
        const node = Object.assign(document.createElement(tag), props);
        node.append(...children);
        return node;
    }

    async function ensureDatabase() {
        database ||= await openDatabase();
    }

    // Draws the three slots of a title into `container`; onPlay gets a number.
    async function mountSlots(container, id, onPlay) {
        await ensureDatabase();
        await migrate(id);
        const rows = el('ul', { className: 'cheat-list' });
        const message = el('p', { className: 'cheat-error' });
        const picker = el('input', { type: 'file', id: 'save-import-file', hidden: true });
        let importInto = 1;

        const action = (label, className, run) => {
            const button = el('button', { type: 'button', className, textContent: label });
            button.addEventListener('click', async () => {
                message.textContent = '';
                try { await run(); }
                catch (error) { message.textContent = error.message || String(error); }
            });
            return button;
        };

        async function render() {
            const items = [];
            for (const number of SLOTS) {
                const records = await slotRecords(id, number);
                const used = records.length > 0;
                const when = used ? new Date(Math.max(...records.map(r => r.savedAt))).toLocaleString() : 'Empty';
                const play = action(used ? 'Play' : 'New game', 'cheat-activate save-play', () => {
                    onPlay(number);
                });
                // The running game's slot is being written; leave it alone.
                const busy = timer && game === id && slot === number;
                const buttons = busy ? [el('span', { textContent: 'In use' })] : [play, action('Import', 'cheat-add save-import', () => {
                    importInto = number;
                    picker.value = '';
                    picker.click();
                })];
                if (used && !busy) {
                    buttons.push(action('Backup', 'cheat-add save-backup', () =>
                        download(`azahar-${id}-slot${number}.azsave.json`, backup(id, records))));
                    const main = mainFile(records);
                    if (main) buttons.push(action(`Download "${main.entry.path.split('/').pop()}"`, 'cheat-add save-main',
                        () => download(main.entry.path.split('/').pop(), main.entry.data)));
                    buttons.push(action('Delete', 'cheat-add save-delete', async () => {
                        if (!window.confirm(`Delete the save in slot ${number}? This cannot be undone.`)) return;
                        await write(store => { for (const r of records) store.delete(r.path); });
                        await render();
                    }));
                }
                const row = el('li', { className: 'save-slot' },
                    el('strong', { textContent: `Slot ${number}` }), el('span', { textContent: when }),
                    el('div', { className: 'cheat-actions' }, ...buttons));
                row.dataset.slot = number;
                items.push(row);
            }
            rows.replaceChildren(...items);
        }

        picker.addEventListener('change', async () => {
            const file = picker.files[0];
            if (!file) return;
            message.textContent = '';
            try {
                if ((await slotRecords(id, importInto)).length &&
                    !window.confirm(`Replace the save in slot ${importInto}?`)) return;
                await importFile(id, importInto, file);
                await render();
            } catch (error) {
                message.textContent = `Import failed: ${error.message || error}`;
            }
        });

        container.replaceChildren(rows, message, picker);
        await render();
    }

    // Shows the slot menu before boot and resolves with the one to play.
    function pickSlot(id) {
        const body = el('div');
        const dialog = el('dialog', { id: 'save-menu', className: 'cheat-menu' },
            el('h2', { textContent: 'Save Slots' }),
            el('p', { className: 'cheat-game', textContent: `Game ${id} · pick the save to play with` }),
            body);
        // A slot has to be chosen; Escape must not boot the wrong one.
        dialog.addEventListener('cancel', event => event.preventDefault());
        for (const type of ['keydown', 'keypress', 'keyup']) {
            dialog.addEventListener(type, event => event.stopPropagation());
        }
        document.body.appendChild(dialog);
        return new Promise(resolve => {
            const play = number => { dialog.close(); dialog.remove(); resolve(number); };
            mountSlots(body, id, play).then(() => dialog.showModal(), error => {
                // attach() has opened the database, so this is unexpected:
                // offer no slot rather than boot into the wrong one.
                body.textContent = error.message || String(error);
                dialog.showModal();
            });
        });
    }

    // The shelf already asked which slot to play.
    let chosen = null;
    function preselect(id, number) { chosen = { id, number }; }

    // Called by azahar_ui.js before the core loads a title.
    async function attach(fileSystem, romPath, logger = () => {}) {
        // split.html's consoles would overwrite each other's saves.
        if (document.documentElement.classList.contains('split-seat') || timer) return;
        FS = fileSystem;
        log = logger;
        try {
            database = await openDatabase();
            game = window.AzaharCheats?.readTitleId(FS, romPath) || '';
            slot = 1;
            if (game) {
                await migrate(game);
                slot = chosen?.id === game && SLOTS.includes(chosen.number) ? chosen.number : await pickSlot(game);
            }
            const count = await restore();
            show(`${game ? `Save slot ${slot}: ` : ''}${count ? 'stored in-game save restored.' : 'no stored in-game save yet.'}`);
            log(`In-game saves restored: ${count} (slot ${slot}).`);
        } catch (error) {
            // Never overwrite stored saves that could not be read back.
            database = null;
            show(`In-game saves are off for this session: ${error?.message || error}`);
            log(`In-game saves unavailable: ${error?.message || error}`);
            return;
        }
        navigator.storage?.persist?.().catch(() => {});
        timer = setInterval(check, CHECK_MS);
        document.addEventListener('visibilitychange', () => { if (document.hidden) check(true); });
        window.addEventListener('beforeunload', event => {
            // Ask before leaving while a change is still being stored.
            if (check(true)) { event.preventDefault(); event.returnValue = ''; }
        });
    }

    window.AzaharGameSaves = { attach, mountSlots, preselect };
})();
