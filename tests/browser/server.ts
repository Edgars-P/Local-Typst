import type { TestProject } from 'vitest/node';
import { createServer } from 'vite';

/** A dev server of its own, so that `pnpm dev` can keep running. */
export default async function (project: TestProject) {
	const server = await createServer({
		cacheDir: 'node_modules/.vite-test',
		logLevel: 'error',
		server: { port: 5199, hmr: false, watch: null },
	});
	await server.listen();
	project.provide('url', server.resolvedUrls!.local[0]);
	return () => server.close();
}

declare module 'vitest' {
	interface ProvidedContext {
		url: string;
	}
}
