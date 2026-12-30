import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer, { type Page } from 'puppeteer-core';
import { inject } from 'vitest';

const CANDIDATES = [
	process.env.BROWSER_PATH,
	'C:/Program Files/Google/Chrome/Application/chrome.exe',
	'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	'/usr/bin/google-chrome',
	'/usr/bin/chromium',
];

export interface App {
	page: Page;
	/** uncaught errors in the page */
	errors: string[];
	close(): Promise<void>;
}

/** Open the app in a throwaway browser profile, with the helpers of `page.js` as globals. */
export async function launch(): Promise<App> {
	const executablePath = CANDIDATES.find((p) => p && fs.existsSync(p));
	if (!executablePath) throw new Error('No Chrome or Edge found; set BROWSER_PATH');
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-test-'));
	const browser = await puppeteer.launch({ executablePath, userDataDir, headless: true, defaultViewport: { width: 1500, height: 900 }, args: ['--no-first-run'] });
	const page = await browser.newPage();
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('dialog', (d) => void d.accept());
	await page.goto(inject('url'), { waitUntil: 'load' });
	// as a string, because Vitest would rewrite an import() in a function
	await page.evaluate("import('/tests/browser/page.js').then(() => {})");
	return {
		page,
		errors,
		async close() {
			await browser.close();
			fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
		},
	};
}
