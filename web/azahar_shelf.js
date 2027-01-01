/**
 * Azahar Web — My Games shelf (azahar_shelf.js)
 * Keeps game files the player adds from their own device (copied to the
 * Origin Private File System) as cover cards that boot without picking the
 * file again. Details: name, cover, play time, save slots and save states.
 */
(function () {
    'use strict';

    const DATABASE = 'azahar-shelf';
    const STORE = 'games';
    const DIRECTORY = 'shelf';
    const FILE_TYPES = '.3ds,.cci,.cxi,.cia,.3dsx,.elf,.app';
    const TICK_SECONDS = 10;

    const section = document.getElementById('game-shelf');
    if (!section || document.documentElement.classList.contains('split-seat')) return;

    let database = null;
    let launched = '';        // shelf entry booted on this page
    let runningId = '';

    function request(req) {
        return new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    const games = () => database.transaction(STORE).objectStore(STORE);
    const getAll = () => request(games().getAll());
    const get = id => request(games().get(id));

    function change(run) {
        const transaction = database.transaction(STORE, 'readwrite');
        run(transaction.objectStore(STORE));
        return new Promise((resolve, reject) => {
            transaction.oncomplete = resolve;
            transaction.onerror = transaction.onabort = () => reject(transaction.error);
        });
    }

    // Read and write one record in a single transaction, so the play-time
    // timer and an edit cannot overwrite each other.
    const update = (id, patch) => change(store => {
        store.get(id).onsuccess = event => {
            const game = event.target.result;
            if (game) store.put(Object.assign(game, typeof patch === 'function' ? patch(game) : patch));
        };
    });

    async function directory() {
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle(DIRECTORY, { create: true });
    }

    // Program ID from an NCSD (.3ds/.cci) or NCCH (.cxi/.app) header, or ''.
    async function readTitleId(file) {
        const read = async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
        const text = bytes => String.fromCharCode(...bytes);
        let ncch = 0;
        if (text(await read(0x100, 4)) === 'NCSD') {
            ncch = new DataView((await read(0x120, 4)).buffer).getUint32(0, true) * 0x200;
        }
        if (text(await read(ncch + 0x100, 4)) !== 'NCCH') return '';
        const id = [...await read(ncch + 0x118, 8)].reverse()
            .map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
        return /^[0-9A-F]{16}$/.test(id) ? id : '';
    }

    function el(tag, props = {}, ...children) {
        const node = Object.assign(document.createElement(tag), props);
        node.append(...children);
        return node;
    }

    function button(label, className, onClick) {
        const node = el('button', { type: 'button', className, textContent: label });
        node.addEventListener('click', onClick);
        return node;
    }

    const size = bytes => bytes >= 1 << 30 ? `${(bytes / (1 << 30)).toFixed(1)} GB`
        : `${Math.max(1, Math.round(bytes / (1 << 20)))} MB`;

    function duration(seconds) {
        const minutes = Math.floor((seconds || 0) / 60);
        return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
    }

    // ── Shelf ────────────────────────────────────────────────────────
    let row, note, picker, coverUrls = [];

    function cover(game, urls) {
        if (!game.cover) return el('span', { className: 'shelf-cover shelf-blank', textContent: game.name });
        const url = URL.createObjectURL(game.cover);
        urls.push(url);
        return el('img', { className: 'shelf-cover', src: url, alt: '' });
    }

    async function render() {
        const list = (await getAll()).sort((a, b) => (b.lastPlayed || b.addedAt) - (a.lastPlayed || a.addedAt));
        coverUrls.forEach(url => URL.revokeObjectURL(url));
        coverUrls = [];
        row.replaceChildren(...list.map(game => {
            const open = button('', 'shelf-open', () => void openDetails(game.id));
            open.setAttribute('aria-label', `Details for ${game.name}`);
            open.append(cover(game, coverUrls), el('span', { className: 'shelf-name', textContent: game.name }));
            const card = el('div', { className: 'shelf-game' }, open,
                button('▶ Play', 'cheat-activate shelf-play', () => void play(game.id)));
            card.dataset.game = game.id;
            return card;
        }));
        if (!list.length) row.append(el('p', { className: 'mode-help',
            textContent: 'Add a game file you own to keep it here and start it with one click.' }));
    }

    async function addGame(file) {
        note.textContent = '';
        const { quota = 0, usage = 0 } = await navigator.storage.estimate();
        if (quota && file.size > quota - usage) {
            throw new Error(`Not enough browser storage: ${size(file.size)} needed, ${size(quota - usage)} free.`);
        }
        navigator.storage.persist?.().catch(() => {});
        const id = crypto.randomUUID();
        const handle = await (await directory()).getFileHandle(id, { create: true });
        try {
            note.textContent = `Copying ${file.name} (${size(file.size)}) into this browser...`;
            await file.stream().pipeTo(await handle.createWritable());
            const game = {
                id, titleId: await readTitleId(file), fileName: file.name, size: file.size,
                name: file.name.replace(/\.[^.]+$/, '').replace(/\s*\([^)]*\)/g, '').trim() || file.name,
                cover: null, playSeconds: 0, lastPlayed: 0, addedAt: Date.now(),
            };
            await change(store => store.put(game));
        } catch (error) {
            await (await directory()).removeEntry(id).catch(() => {});
            throw error;
        }
        note.textContent = '';
        await render();
    }

    // Boots a shelf game. A page can boot one title, so a used one reloads.
    async function play(id, slot = 0) {
        const ui = window.AzaharUI;
        if (ui.needsFreshSession()) {
            const url = new URL(location.href);
            url.searchParams.set('shelf', id);
            if (slot) url.searchParams.set('slot', String(slot));
            location.assign(url.toString());
            return;
        }
        try {
            const game = await get(id);
            if (!game) return;
            const stored = await (await (await directory()).getFileHandle(id)).getFile();
            if (slot && game.titleId) window.AzaharGameSaves.preselect(game.titleId, slot);
            launched = id;
            section.hidden = true;
            // The shelf's copy is already in private storage: do not stage a second one.
            const rom = window.AzaharRomFS.markStored(new File([stored], game.fileName));
            if (!await ui.loadRomBytes(rom, game.fileName, true)) {
                // The status line says why; offer the shelf again.
                section.hidden = false;
                launched = '';
                return;
            }
            await update(id, { lastPlayed: Date.now() });
        } catch (error) {
            section.hidden = false;
            note.textContent = `Could not start the game: ${error.message || error}`;
        }
    }

    // ── Details ──────────────────────────────────────────────────────
    // Crops a chosen picture to the card's shape and keeps it small.
    async function makeCover(file) {
        const image = await createImageBitmap(file);
        const canvas = el('canvas', { width: 396, height: 474 });
        const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
        canvas.getContext('2d').drawImage(image, (canvas.width - image.width * scale) / 2,
            (canvas.height - image.height * scale) / 2, image.width * scale, image.height * scale);
        return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    }

    async function renderStates(container, game, message) {
        const Store = window.AzaharSaveStateStore;
        if (!Store || !game.titleId) {
            container.replaceChildren(el('p', { className: 'mode-help',
                textContent: 'Play this game once to see its save states.' }));
            return;
        }
        const store = await Store.open();
        const records = (await store.list()).filter(r => r.programId === game.titleId).sort((a, b) => a.slot - b.slot);
        const redraw = async () => {
            await window.AzaharUI.refreshSaveStates?.();
            await renderStates(container, game, message);
        };
        const input = el('input', { type: 'file', accept: '.cst', hidden: true, id: 'shelf-state-file' });
        input.addEventListener('change', async () => {
            const file = input.files[0];
            if (!file) return;
            message.textContent = '';
            try {
                const bytes = new Uint8Array(await file.arrayBuffer());
                // "CST\x1B", then the program ID as low and high words.
                const view = new DataView(bytes.buffer);
                if (bytes.length < 256 || view.getUint32(0) !== 0x4353541B) throw new Error('Not a save-state file.');
                const programId = [view.getUint32(8, true), view.getUint32(4, true)]
                    .map(word => word.toString(16).padStart(8, '0')).join('').toUpperCase();
                if (programId !== game.titleId) throw new Error(`That state is for game ${programId}.`);
                const slot = Array.from({ length: 10 }, (_, i) => i + 1).find(n => !records.some(r => r.slot === n));
                if (!slot) throw new Error('All 10 state slots are full. Delete one first.');
                await store.put({ key: `${programId}:${slot}`, programId, slot, romName: game.fileName,
                    savedAt: Date.now(), size: bytes.length, data: new Blob([bytes]) });
                await redraw();
            } catch (error) {
                message.textContent = `Import failed: ${error.message || error}`;
            }
            input.value = '';   // so the same file name can be picked again
        });
        const items = records.map(record => el('li', {},
            el('span', { textContent: `State ${record.slot} · ${new Date(record.savedAt).toLocaleString()} ` }),
            button('Download', 'cheat-add', () => {
                const link = el('a', { href: URL.createObjectURL(record.data),
                    download: `${record.programId}.${String(record.slot).padStart(2, '0')}.cst` });
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            }),
            button('Delete', 'cheat-add', async () => {
                if (!window.confirm(`Delete save state ${record.slot}?`)) return;
                await store.delete(record.key);
                await redraw();
            })));
        container.replaceChildren(el('ul', { className: 'cheat-list' }, ...items),
            button('Import state', 'cheat-add', () => input.click()), input,
            el('p', { className: 'mode-help', textContent: 'Load a state from the Saves panel while the game runs.' }));
    }

    async function openDetails(id) {
        const game = await get(id);
        if (!game) return;
        const urls = [];
        const message = el('p', { className: 'cheat-error' });
        const dialog = el('dialog', { id: 'shelf-details', className: 'cheat-menu' });
        const close = () => dialog.close();

        const picture = el('div', { className: 'shelf-detail-cover' }, cover(game, urls));
        const coverInput = el('input', { type: 'file', accept: 'image/*', hidden: true, id: 'shelf-cover-file' });
        coverInput.addEventListener('change', async () => {
            if (!coverInput.files[0]) return;
            try {
                const blob = await makeCover(coverInput.files[0]);
                await update(id, { cover: blob });
                picture.replaceChildren(cover({ ...game, cover: blob }, urls));
                await render();
            } catch (_) { message.textContent = 'That picture could not be read.'; }
        });

        const name = el('input', { type: 'text', id: 'shelf-name', value: game.name, maxLength: 80 });
        name.addEventListener('change', async () => {
            const value = name.value.trim();
            if (!value) { name.value = game.name; return; }
            game.name = value;
            await update(id, { name: value });
            await render();
        });

        const slots = el('div');
        const states = el('div');
        const info = [`Game ID: ${game.titleId || 'known after the first start'}`,
            `Play time: ${duration(game.playSeconds)}`, `File: ${game.fileName} (${size(game.size)})`];

        dialog.append(
            el('div', { className: 'cheat-header' }, el('h2', { textContent: 'Game details' }),
                button('▶ Play', 'cheat-activate', () => { close(); void play(id); }), button('Close', 'cheat-add', close)),
            picture, button('Change cover', 'cheat-add', () => coverInput.click()), coverInput,
            el('label', { className: 'mode-help', textContent: 'Name' }), name,
            ...info.map(text => el('p', { className: 'cheat-game', textContent: text })),
            el('h3', { textContent: 'Save slots' }), slots,
            el('h3', { textContent: 'Save states' }), states,
            message,
            button('Remove game', 'cheat-skip', async () => {
                if (!window.confirm(`Remove "${game.name}" from the shelf? Its saves are kept.`)) return;
                await change(store => store.delete(id));
                await (await directory()).removeEntry(id).catch(() => {});
                close();
                await render();
            }));
        dialog.addEventListener('close', () => { urls.forEach(url => URL.revokeObjectURL(url)); dialog.remove(); });
        // The core cancels keys that reach window, which would stop typing here.
        for (const type of ['keydown', 'keypress', 'keyup']) {
            dialog.addEventListener(type, event => event.stopPropagation());
        }
        document.body.appendChild(dialog);
        dialog.showModal();
        try {
            if (game.titleId) {
                await window.AzaharGameSaves.mountSlots(slots, game.titleId, slot => { close(); void play(id, slot); });
            } else {
                slots.append(el('p', { className: 'mode-help', textContent: 'Save slots need a .3ds, .cci or .cxi file.' }));
            }
            await renderStates(states, game, message);
        } catch (error) {
            message.textContent = error.message || String(error);
        }
    }

    // ── Play time ────────────────────────────────────────────────────
    async function countPlayTime() {
        if (document.hidden || !window.AzaharUI?.isRunning()) return;
        const game = launched ? await get(launched)
            : (await getAll()).find(entry => entry.titleId && entry.titleId === runningId);
        if (game) await update(game.id, current => ({ playSeconds: (current.playSeconds || 0) + TICK_SECONDS }));
    }

    async function init() {
        note = el('p', { className: 'cheat-error' });
        picker = el('input', { type: 'file', id: 'shelf-add-file', accept: FILE_TYPES, hidden: true });
        picker.addEventListener('change', async () => {
            const file = picker.files[0];
            picker.value = '';
            if (!file) return;
            try { await addGame(file); }
            catch (error) { note.textContent = error.message || String(error); }
        });
        row = el('div', { className: 'shelf-row' });
        section.append(el('div', { className: 'shelf-header' }, el('h2', { textContent: 'My Games' }),
            button('+ Add game', 'btn btn-secondary shelf-add', () => picker.click())), row, note, picker);

        window.addEventListener('azahar-title-changed', event => {
            runningId = String(event.detail?.programId || '').toUpperCase();
            section.hidden = true;
            if (launched && runningId) void update(launched, current => current.titleId ? {} : { titleId: runningId });
        });
        setInterval(() => void countPlayTime(), TICK_SECONDS * 1000);

        if (!navigator.storage?.getDirectory || !window.indexedDB) return;
        const open = indexedDB.open(DATABASE, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' });
        database = await request(open);
        await render();
        section.hidden = false;

        const query = new URLSearchParams(location.search);
        const wanted = query.get('shelf');
        if (wanted) {
            // A later reload must not start the game again.
            const slot = Number(query.get('slot')) || 0;
            const url = new URL(location.href);
            url.searchParams.delete('shelf');
            url.searchParams.delete('slot');
            history.replaceState(null, '', url);
            await play(wanted, slot);
        }
    }

    init().catch(error => console.warn('Game shelf unavailable:', error));
})();
