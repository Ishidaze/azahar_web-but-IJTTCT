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
