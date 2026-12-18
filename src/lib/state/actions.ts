import { toast } from 'svelte-sonner';
import { Project, fsSupported } from '$lib/fs/project';
import { app } from './app.svelte';
import { prompt } from './prompt.svelte';

export async function openFolder() {
	if (!fsSupported()) {
		toast.error('This browser does not support the File System Access API. Use Chrome or Edge.');
		return;
	}
	try {
		const p = await Project.pick();
		await app.openProject(p);
	} catch (e) {
		if ((e as DOMException).name !== 'AbortError') toast.error(String((e as Error).message));
	}
}

export async function newFile() {
	if (!app.project) return;
	const name = await prompt.ask('New file', 'untitled.typ', 'Path relative to the project root.');
	if (name) await app.createFile('/' + name.replace(/^\/+/, ''));
}

export function zoomBy(f: number) {
	app.settings.fit = null;
	app.settings.zoom = Math.min(8, Math.max(0.1, Math.round(app.settings.zoom * f * 100) / 100));
}
