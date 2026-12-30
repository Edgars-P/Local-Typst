import { expect, test } from 'vitest';
import { Buffers } from '$lib/state/buffers';

test('builds the text only when it is read, and once', () => {
	let built = 0;
	const b = new Buffers();
	b.set('/a.typ', { toString: () => (built++, 'text') });
	expect(b.has('/a.typ')).toBe(true);
	expect(built).toBe(0);
	expect(b.get('/a.typ')).toBe('text');
	expect(b.get('/a.typ')).toBe('text');
	expect(built).toBe(1);
});

test('an empty text is not a missing one', () => {
	const b = new Buffers();
	b.set('/a.typ', '');
	expect(b.get('/a.typ')).toBe('');
	expect(b.get('/b.typ')).toBeUndefined();
});
