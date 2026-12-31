/**
 * Azahar Web — In-game saves (azahar_game_saves.js)
 * The core writes a game's own save data into the in-memory filesystem, which
 * is lost on reload. This keeps a copy in IndexedDB: it is written back before
 * a ROM boots, and updated whenever the files change while playing.
 */
(function () {
    'use strict';

    const SDMC = '/home/web_user/.local/share/azahar-emu/sdmc/Nintendo 3DS';
    const DATABASE = 'azahar-ingame-saves';
    const STORE = 'saves';
    const CHECK_MS = 2000;

    let FS = null;
    let log = () => {};
    let database = null;
    const persisted = new Map();   // save root -> signature already stored
    const lastSeen = new Map();    // save root -> signature at the previous check
    let timer = null;
    let queue = Promise.resolve();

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
        const record = { path: root, entries: snapshot(root), savedAt: Date.now() };
        persisted.set(root, current);
        // One write at a time, in the order the snapshots were taken.
        queue = queue.then(async () => {
            const transaction = database.transaction(STORE, 'readwrite');
            transaction.objectStore(STORE).put(record);
            await new Promise((resolve, reject) => {
                transaction.oncomplete = resolve;
                transaction.onerror = transaction.onabort = () => reject(transaction.error);
            });
            show(`In-game save stored at ${new Date(record.savedAt).toLocaleTimeString()}.`);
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

    async function restore() {
        const records = await request(database.transaction(STORE).objectStore(STORE).getAll());
        for (const record of records) {
            const base = `${SDMC}/${record.path}`;
            FS.mkdirTree(base);
            for (const entry of record.entries) {
                if (entry.data) {
                    FS.mkdirTree(`${base}${entry.path}`.replace(/\/[^/]*$/, ''));
                    FS.writeFile(`${base}${entry.path}`, entry.data);
                } else {
                    FS.mkdirTree(`${base}${entry.path}`);
                }
            }
            persisted.set(record.path, signature(record.path));
        }
        return records.length;
    }

    // Called by azahar_ui.js before the core loads a title.
    async function attach(fileSystem, logger = () => {}) {
        // split.html's consoles would overwrite each other's saves.
        if (document.documentElement.classList.contains('split-seat') || timer) return;
        FS = fileSystem;
        log = logger;
        try {
            database = await openDatabase();
            const count = await restore();
            show(count ? 'Stored in-game saves restored.' : 'No stored in-game save yet.');
            log(`In-game saves restored: ${count}.`);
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

    window.AzaharGameSaves = { attach };
})();
