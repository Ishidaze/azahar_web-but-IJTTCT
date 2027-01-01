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

        console.log('Test 5: a game added to the shelf boots, keeps its details and counts play time...');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#game-shelf:not([hidden])');
        await (await page.$('#shelf-add-file')).uploadFile(ELF);
        await page.waitForSelector('.shelf-game');
        await page.click('.shelf-open');
        await page.waitForSelector('#shelf-details[open]');
        await page.$eval('#shelf-name', input => {
            input.value = 'Counter';
            input.dispatchEvent(new Event('change'));
        });
        await page.waitForFunction(() => document.querySelector('.shelf-name').textContent === 'Counter');
        // Chromebooks stage picked files into private storage; the shelf's copy is already there.
        await page.evaluate(() => localStorage.setItem('azahar-rom-staging', '1'));
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.shelf-play');
        await page.waitForFunction(() => document.getElementById('status')?.textContent.includes('Emulator ready'),
            { timeout: 90000 });
        await page.click('.shelf-play');
        await page.waitForFunction(() => document.getElementById('cheat-menu')?.open, { timeout: 30000 });
        await page.click('#cheat-skip');
        await page.waitForFunction(file => {
            try { return window.Module.FS.readFile(file)[0] >= 1; } catch (_) { return false; }
        }, { timeout: 90000 }, SAVE);
        assert.strictEqual(await page.evaluate(() => window.AzaharRomFS.isStaged('/rom.elf')), false,
            'Play must not copy the shelf game a second time');
        await page.evaluate(() => localStorage.removeItem('azahar-rom-staging'));
        await page.waitForFunction(() => new Promise(resolve => {
            const open = indexedDB.open('azahar-shelf');
            open.onsuccess = () => {
                const all = open.result.transaction('games').objectStore('games').getAll();
                all.onsuccess = () => {
                    open.result.close();
                    resolve(all.result[0].name === 'Counter' && all.result[0].playSeconds >= 10);
                };
            };
        }), { timeout: 60000, polling: 1000 });

        console.log('Test 6: details show the save slots, import save states and remove the game...');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.shelf-play');
        const rom = Buffer.alloc(0x4200);
        rom.write('NCSD', 0x100);
        rom.writeUInt32LE(0x20, 0x120);
        rom.write('NCCH', 0x4100);
        Buffer.from([0x00, 0x5E, 0x05, 0x00, 0x00, 0x00, 0x04, 0x00]).copy(rom, 0x4118);
        const romFile = path.join(os.tmpdir(), 'Shelf Test (USA).3ds');
        fs.writeFileSync(romFile, rom);
        await (await page.$('#shelf-add-file')).uploadFile(romFile);
        await page.waitForFunction(() => document.querySelectorAll('.shelf-game').length === 2);
        await page.click('[aria-label="Details for Shelf Test"]');
        await page.waitForFunction(() => document.querySelectorAll('#shelf-details .save-slot').length === 3 &&
            document.getElementById('shelf-state-file'));
        assert.ok(await page.evaluate(() => document.getElementById('shelf-details').textContent.includes(
            'Game ID: 0004000000055E00')));
        const state = programLow => {
            const bytes = Buffer.alloc(512);
            bytes.write('CST\x1b', 0, 'latin1');
            bytes.writeUInt32LE(programLow, 4);
            bytes.writeUInt32LE(0x00040000, 8);
            const file = path.join(os.tmpdir(), 'azahar-test.cst');
            fs.writeFileSync(file, bytes);
            return file;
        };
        await (await page.$('#shelf-state-file')).uploadFile(state(0x12345));
        await page.waitForFunction(() => /for game 0004000000012345/.test(
            document.getElementById('shelf-details').textContent));
        await (await page.$('#shelf-state-file')).uploadFile(state(0x55e00));
        await page.waitForFunction(() => document.getElementById('shelf-details').textContent.includes('State 1'));
        await page.click('#shelf-details .cheat-skip');
        await page.waitForFunction(() => document.querySelectorAll('.shelf-game').length === 1);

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
