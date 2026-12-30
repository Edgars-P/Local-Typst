// Nothing the user typed, and nothing another program wrote, may get lost.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { launch, type App } from './launch';

let t: App;
beforeAll(async () => void (t = await launch()));
afterAll(() => t?.close());
afterEach(() => expect(t.errors.splice(0)).toEqual([]));

test('autosave does not overwrite a change made by another program', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': 'base' });
		insert(4, ' mine');
		await sleep(150);
		await disk.write('main.typ', 'EXTERNAL');
		await sleep(2000);
		return { conflicts: [...app.conflicts], disk: await disk.read('main.typ'), editor: text() };
	});
	expect(r).toEqual({ conflicts: ['/main.typ'], disk: 'EXTERNAL', editor: 'base mine' });
});

test('external changes show up in the editor and preview', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': 'base' });
		const seen = [];
		for (const s of ['one', 'base', 'two']) {
			await disk.write('main.typ', s);
			await sleep(800);
			seen.push(text());
		}
		await settle();
		return { seen, problems: await problems() };
	});
	expect(r).toEqual({ seen: ['one', 'base', 'two'], problems: [] });
});

test('our own saves are not mistaken for external changes', async () => {
	const r = await t.page.evaluate(async () => {
		const delay = app.settings.autosaveDelay;
		app.settings.autosaveDelay = 30;
		await openProject({ 'main.typ': 's' });
		for (let i = 0; i < 100; i++) {
			insert(view().state.doc.length, `w${i} `);
			await sleep((i % 7) * 12);
		}
		await sleep(1500);
		await settle();
		app.settings.autosaveDelay = delay;
		return { saved: (await disk.read('main.typ')) === text(), conflicts: app.conflicts.size, dirty: app.dirty.size, problems: await problems() };
	});
	expect(r).toEqual({ saved: true, conflicts: 0, dirty: 0, problems: [] });
});

test('renaming the main file keeps it compiling', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': '= Hello' });
		await app.rename('/main.typ', '/doc.typ', false);
		await settle(1500);
		return { main: app.mainPath, tabs: [...app.openTabs], old: await disk.read('main.typ'), problems: await problems(), messages: messages() };
	});
	expect(r).toEqual({ main: '/doc.typ', tabs: ['/doc.typ'], old: null, problems: [], messages: [] });
});

test('renaming a folder keeps unsaved edits and its files usable', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': '#include "sub2/a.typ"\n#include "sub2/b.typ"', 'sub/a.typ': 'old', 'sub/b.typ': 'b' });
		await app.openFile('/sub/a.typ');
		await sleep(200);
		insert(3, ' new');
		await app.rename('/sub', '/sub2', true);
		await sleep(1500);
		await settle();
		return { active: app.activePath, editor: text(), disk: await disk.read('sub2/a.typ'), dirty: app.dirty.size, messages: messages() };
	});
	expect(r).toEqual({ active: '/sub2/a.typ', editor: 'old new', disk: 'old new', dirty: 0, messages: [] });
});

test('importing over an open file updates it, or asks if it has unsaved edits', async () => {
	const r = await t.page.evaluate(async () => {
		const run = async (edit: boolean) => {
			await openProject({ 'main.typ': 'OLD' });
			if (edit) insert(3, ' edit');
			await app.importFiles('/', [new File(['IMPORTED'], 'main.typ')]);
			await sleep(1500);
			return [text(), await disk.read('main.typ'), app.conflicts.size];
		};
		return { clean: await run(false), dirty: await run(true) };
	});
	expect(r).toEqual({ clean: ['IMPORTED', 'IMPORTED', 0], dirty: ['OLD edit', 'IMPORTED', 1] });
});

test('creating a file that exists opens it instead of emptying it', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': 'main', 'a.typ': 'content' });
		await app.createFile('/a.typ');
		return [app.activePath, await disk.read('a.typ')];
	});
	expect(r).toEqual(['/a.typ', 'content']);
});

test('closing a project saves edits that autosave had not written yet', async () => {
	const saved = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': 'text' });
		insert(4, ' typed just now');
		await app.closeProject();
		return disk.read('main.typ');
	});
	expect(saved).toBe('text typed just now');
});

test('Windows line endings survive editing, and offsets agree with the compiler', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': '= A\r\n\r\nline *one*\r\n\r\nword target here\r\n' });
		const at = text().indexOf('target');
		const before = await app.client.cursor('/main.typ', at);
		insert(view().state.doc.length, 'z');
		await sleep(1200);
		await settle();
		return { found: before.length, before, after: await app.client.cursor('/main.typ', at), disk: await disk.read('main.typ') };
	});
	expect(r.found).toBe(1);
	expect(r.after).toEqual(r.before);
	expect(r.disk).toBe('= A\r\n\r\nline *one*\r\n\r\nword target here\r\nz');
});

test('a failed read does not lose the change', async () => {
	const r = await t.page.evaluate(async () => {
		await openProject({ 'main.typ': '#include "b.typ"', 'b.typ': 'v0' });
		const { project } = app;
		const read = project.read.bind(project);
		let failures = 1;
		project.read = async (p: string) => {
			if (p === '/b.typ' && failures-- > 0) throw new DOMException('swapped out', 'NotFoundError');
			return read(p);
		};
		await disk.write('b.typ', 'v1 changed');
		await sleep(3000);
		await settle();
		return { failed: failures < 1, problems: await problems() };
	});
	expect(r).toEqual({ failed: true, problems: [] });
});
