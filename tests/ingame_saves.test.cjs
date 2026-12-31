/**
 * ingame_saves.test.cjs
 * Boots a tiny homebrew (tests/fixtures/savecounter) on the real core. It
 * keeps a boot counter in its save data, so the counter reaching 2 after a
 * page reload shows that in-game saves survive.
 */
'use strict';

const puppeteer = require('puppeteer-core');
const { listen } = require('../web/server.cjs');
const cfg = require('./config.cjs');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ELF = path.join(__dirname, 'fixtures', 'savecounter', 'savecounter.elf');
const SAVE = '/home/web_user/.local/share/azahar-emu/sdmc/Nintendo 3DS/' +
    `${'0'.repeat(32)}/${'0'.repeat(32)}/title/00000000/00000000/data/00000001/main`;

async function runTests() {
    if (!cfg.chromePath) {
        console.log('SKIP: Chrome not found (set CHROME_PATH).');
        return;
    }
    const server = await listen(8793, '127.0.0.1');
    const browser = await puppeteer.launch({
        executablePath: cfg.chromePath,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']
    });
    try {
        const page = await browser.newPage();
        const boot = async expected => {
            await page.waitForFunction(() => document.getElementById('status')?.textContent.includes('Emulator ready'),
                { timeout: 90000 });
            await (await page.$('#rom-file')).uploadFile(ELF);
            await page.waitForFunction(() => !document.getElementById('btn-load').disabled);
            await page.click('#btn-load');
            await page.waitForFunction(() => document.getElementById('cheat-menu')?.open, { timeout: 30000 });
            await page.click('#cheat-skip');
            await page.waitForFunction((file, count) => {
                try { return window.Module.FS.readFile(file)[0] === count; } catch (_) { return false; }
            }, { timeout: 90000 }, SAVE, expected);
            await page.waitForFunction(() =>
                document.getElementById('ingame-save-status').textContent.startsWith('In-game save stored'),
                { timeout: 30000 });
        };

        await page.goto('http://127.0.0.1:8793/index.html', { waitUntil: 'domcontentloaded' });
        console.log('Test 1: a game\'s save is stored while it runs...');
        await boot(1);
        console.log('Test 2: the save is back after a reload...');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await boot(2);
        console.log('Test 3: three save slots stay separate, and old saves become slot 1...');
        const ID = '0004000000055E00';
        const ZEROS = '0'.repeat(32);
        const ROOT = `${ZEROS}/${ZEROS}/title/00040000/00055e00/data`;
        const DIR = `/home/web_user/.local/share/azahar-emu/sdmc/Nintendo 3DS/${ROOT}`;
        page.on('dialog', dialog => dialog.accept());
        // Starts a fresh page and opens the slot menu for a made-up NCSD ROM.
        const openSlots = async () => {
            await page.reload({ waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => document.getElementById('status')?.textContent.includes('Emulator ready'),
                { timeout: 90000 });
            await page.evaluate(() => {
                const rom = new Uint8Array(0x4200);
                rom.set([78, 67, 83, 68], 0x100);
                rom.set([0x20, 0, 0, 0], 0x120);
                rom.set([78, 67, 67, 72], 0x4100);
                rom.set([0x00, 0x5E, 0x05, 0x00, 0x00, 0x00, 0x04, 0x00], 0x4118);
                window.Module.FS.writeFile('/slots.3ds', rom);
                window.__ready = window.AzaharGameSaves.attach(window.Module.FS, '/slots.3ds');
            });
            await page.waitForFunction(() => document.getElementById('save-menu')?.open);
        };
        const play = async slot => {
            await page.click(`.save-slot[data-slot="${slot}"] .save-play`);
            await page.evaluate(() => window.__ready);
        };
        const readMain = () => page.evaluate(file => {
            try { return Array.from(window.Module.FS.readFile(file)); } catch (_) { return null; }
        }, `${DIR}/00000001/main`);
        const storedAs = () => page.waitForFunction(() =>
            document.getElementById('ingame-save-status').textContent.startsWith('In-game save stored'), { timeout: 30000 });

        // A record from before slots existed.
        await page.evaluate(root => new Promise((resolve, reject) => {
            const open = indexedDB.open('azahar-ingame-saves', 1);
            open.onsuccess = () => {
                const transaction = open.result.transaction('saves', 'readwrite');
                transaction.objectStore('saves').put({ path: root, savedAt: 1, entries: [{ path: '/00000001' },
                    { path: '/00000001/main', data: new Uint8Array([1, 1, 1]) }] });
                transaction.oncomplete = () => { open.result.close(); resolve(); };
                transaction.onerror = () => reject(transaction.error);
            };
        }), ROOT);
        await openSlots();
        await play(2);
        assert.strictEqual(await readMain(), null, 'A new slot starts without a save');
        await page.evaluate(dir => {
            window.Module.FS.mkdirTree(`${dir}/00000001`);
            window.Module.FS.writeFile(`${dir}/00000001/main`, new Uint8Array([2, 2, 2]));
        }, DIR);
        await storedAs();
        await openSlots();
        await play(1);
        assert.deepStrictEqual(await readMain(), [1, 1, 1], 'The old save is in slot 1');
        await openSlots();
        await play(2);
        assert.deepStrictEqual(await readMain(), [2, 2, 2], 'Slot 2 kept its own save');

        console.log('Test 4: a save file imports into a slot and a wrong size is refused...');
        const importInto = async (slot, bytes) => {
            const file = path.join(os.tmpdir(), 'azahar-test-main');
            fs.writeFileSync(file, Buffer.from(bytes));
            await page.click(`.save-slot[data-slot="${slot}"] .save-import`);
            await (await page.$('#save-import-file')).uploadFile(file);
        };
        await openSlots();
        await importInto(3, [9, 9]);
        await page.waitForFunction(() => /Wrong size/.test(document.querySelector('#save-menu .cheat-error').textContent));
        await importInto(3, [3, 3, 3]);
        await page.waitForFunction(() =>
            !document.querySelector('.save-slot[data-slot="3"] span').textContent.includes('Empty'));
        await play(3);
        assert.deepStrictEqual(await readMain(), [3, 3, 3], 'The imported file is slot 3\'s save');

        console.log('--- ALL IN-GAME SAVE TESTS PASSED ---');
    } finally {
        await browser.close();
        server.close();
    }
}

runTests().catch(err => {
    console.error('Test failed with error:', err);
    process.exit(1);
});
