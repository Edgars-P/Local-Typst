// The pages on screen always have to match the current text.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { launch, type App } from './launch';

const LONG = '#set page(numbering: "1")\n' + Array.from({ length: 25 }, (_, i) => `= Section ${i}\n#lorem(450)\n`).join('\n');

let t: App;
beforeAll(async () => void (t = await launch()));
afterAll(() => t?.close());
afterEach(() => expect(t.errors.splice(0)).toEqual([]));

test('renders links whose URL needs escaping', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': 'https://example.org/?a=1&b=2 #link("mailto:a?x=1&body=<b>\\"c\\"")[mail] #link("https://e.org/a<b>")[odd]' });
		return { problems: await problems(), width: document.querySelector<HTMLImageElement>('img.page-svg')!.naturalWidth > 0 };
	});
	expect(r).toEqual({ problems: [], width: true });
});

test('stays current while editing and scrolling, rendering only pages nearby', async () => {
	const r = await t.page.evaluate(async (doc) => {
		await openProject({ 'main.typ': doc });
		const found = [];
		let most = 0;
		for (const [i, spot] of [0.9, 0.1, 0.5, 1, 0].entries()) {
			scroller().scrollTop = spot * scroller().scrollHeight;
			await sleep(50);
			insert(Math.floor(view().state.doc.length * spot), ['x', '\n\n#lorem(400)\n\n', '\n\n#pagebreak()\n\n'][i % 3]);
			await settle();
			found.push(...(await problems()));
			most = Math.max(most, document.querySelectorAll('img.page-svg').length);
		}
		return { found, pages: app.docPages.length > 15, most };
	}, LONG);
	expect(r.found).toEqual([]);
	expect(r.pages).toBe(true);
	expect(r.most).toBeLessThan(8);
});

test('survives the document shrinking and growing', async () => {
	const found = await t.page.evaluate(async (doc) => {
		await openProject({ 'main.typ': doc });
		const out = [];
		for (const s of ['short', doc, '', doc]) {
			scroller().scrollTop = 1e9;
			await settle();
			insert(0, s, view().state.doc.length);
			await settle();
			out.push(...(await problems()));
		}
		return out;
	}, LONG);
	expect(found).toEqual([]);
});

test('PDF export leaves the preview intact, with and without devtools', async () => {
	const r = await t.page.evaluate(async (doc) => {
		await openProject({ 'main.typ': doc });
		const out = [];
		for (const on of [false, true]) {
			app.devtools.enabled = app.devtools.outlines = on;
			await sleep(50);
			await settle();
			const pdf = await app.renderPdf();
			await settle();
			out.push([new TextDecoder().decode(pdf.slice(0, 5)), pdf.length, await problems()]);
		}
		app.devtools.enabled = app.devtools.outlines = false;
		return out;
	}, LONG);
	expect(r[0].slice(0, 1)).toEqual(['%PDF-']);
	expect(r[0][2]).toEqual([]);
	expect(r[1][2]).toEqual([]);
});

test('recovers when the compiler crashes', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': '= Fine' });
		const bomb = '#let b = []\n#for i in range(20000) { b = [#b#box[x]] }\n#b\n';
		insert(0, bomb);
		await settle(700);
		const crashed = app.compilerCrashed;
		insert(0, '', bomb.length);
		await sleep(500);
		await settle(700);
		return { crashed, after: app.compilerCrashed, problems: await problems() };
	});
	expect(r).toEqual({ crashed: true, after: false, problems: [] });
});

test('switching projects during a compile shows the right one', async () => {
	const r = await t.page.evaluate(async (doc) => {
		const out = [];
		for (const wait of [5, 130, 250]) {
			await openProject({ 'main.typ': doc });
			insert(30, 'x');
			await sleep(wait);
			await openProject({ 'main.typ': 'small' });
			out.push([app.docPages.length, text(), await problems()]);
		}
		return out;
	}, LONG);
	expect(r).toEqual(Array(3).fill([1, 'small', []]));
});
