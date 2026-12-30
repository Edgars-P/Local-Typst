// Helpers for the browser tests, running inside the page.
import { app } from '/src/lib/state/app.svelte.ts';
import { Project } from '/src/lib/fs/project.ts';
import { CompilerClient } from '/src/lib/typst/client.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Files of the open test project, accessed like another program would. */
const disk = {
	async file(path, create = false) {
		const parts = path.split('/').filter(Boolean);
		let dir = app.testRoot;
		for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create });
		return dir.getFileHandle(parts.at(-1), { create });
	},
	async write(path, text) {
		const w = await (await disk.file(path, true)).createWritable();
		await w.write(text);
		await w.close();
	},
	/** null if the file doesn't exist */
	async read(path) {
		try {
			return await (await (await disk.file(path)).getFile()).text();
		} catch {
			return null;
		}
	},
};

/** wait until nothing has been compiling or rendering for a while */
async function settle(quiet = 500) {
	for (let since = performance.now(), start = since; performance.now() - since < quiet; await sleep(25)) {
		if (app.compiling || app.svgLoading || app.unsent.size || app.compileSince !== null) since = performance.now();
		if (performance.now() - start > 25000) throw new Error('did not settle');
	}
}

/** create a project in the browser's private storage and open it */
async function openProject(files) {
	const root = await navigator.storage.getDirectory();
	app.testRoot = await root.getDirectoryHandle('test-' + crypto.randomUUID(), { create: true });
	for (const [path, text] of Object.entries(files)) await disk.write(path, text);
	await app.openProject(new Project(app.testRoot));
	await settle();
}

const view = () => {
	const content = document.querySelector('.cm-content');
	return content.cmTile?.view ?? content.cmView?.view ?? content.cmView?.rootView?.view;
};
const text = () => view().state.doc.toString();
const insert = (at, insert, to = at) => view().dispatch({ changes: { from: at, to, insert }, selection: { anchor: at + insert.length }, userEvent: 'input.type' });
const scroller = () => document.querySelector('.page').parentElement.parentElement;
const messages = () => app.diagnostics.map((d) => d.message);

let reference;
/** differences between what is on screen and what a separate compiler makes of the current text */
async function problems() {
	if (!reference || reference.dead) await (reference = new CompilerClient()).ready;
	const files = [];
	for (const p of app.project.files.keys()) {
		const buffer = app.buffers.get(p);
		files.push([p, buffer !== undefined ? new TextEncoder().encode(buffer) : await app.project.read(p)]);
	}
	await reference.setFiles(files, [], true);
	const expected = await reference.compile(app.mainPath, { enabled: app.devtools.enabled, outlines: app.devtools.outlines }, []);
	const out = [];
	if (JSON.stringify(expected.diagnostics.map((d) => d.message)) !== JSON.stringify(messages())) out.push('diagnostics: ' + messages());
	if (!expected.ok) return out;

	const pages = [...document.querySelectorAll('.page')];
	if (pages.length !== expected.pages.length) out.push(`${pages.length} pages instead of ${expected.pages.length}`);
	const area = scroller().getBoundingClientRect();
	let visible = 0;
	for (const [i, el] of pages.entries()) {
		const box = el.getBoundingClientRect();
		if (box.bottom < area.top || box.top > area.bottom) continue;
		visible++;
		const img = el.querySelector('img.page-svg');
		if (!img) {
			out.push(`page ${i} is blank`);
			continue;
		}
		await img.decode().catch(() => out.push(`page ${i} is a broken image`));
		const [{ svg }] = await reference.svg([i]);
		if ((await (await fetch(img.src)).text()) !== svg) out.push(`page ${i} is outdated`);
	}
	if (pages.length && !visible) out.push('no page on screen');
	return out;
}

Object.assign(window, { app, sleep, disk, settle, openProject, view, text, insert, scroller, messages, problems });
