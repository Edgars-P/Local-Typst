import type { InspectHit } from '$lib/typst/protocol';

export const ptToMm = (pt: number) => (pt * 25.4) / 72;
export const fmt = (n: number, d = 1) => (Math.round(n * 10 ** d) / 10 ** d).toString();

const PAPERS: [string, number, number][] = [
	['A3', 841.89, 1190.55], ['A4', 595.28, 841.89], ['A5', 419.53, 595.28], ['A6', 297.64, 419.53],
	['US Letter', 612, 792], ['US Legal', 612, 1008], ['B5', 498.9, 708.66],
];
export function paperName(w: number, h: number): string | null {
	for (const [n, pw, ph] of PAPERS) {
		if (Math.abs(w - pw) < 1.5 && Math.abs(h - ph) < 1.5) return n;
		if (Math.abs(w - ph) < 1.5 && Math.abs(h - pw) < 1.5) return n + ' landscape';
	}
	return null;
}

/** inner content offsets (top, right, bottom, left) encoded in a block hit's detail */
export function contentOffsets(hit: InspectHit): { top: number; right: number; bottom: number; left: number } | null {
	const m = /content-offset (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)/.exec(hit.detail ?? '');
	if (!m) return null;
	const [top, right, bottom, left] = m.slice(1).map(Number);
	return { top, right, bottom, left };
}

export function hitLabel(h: InspectHit): string {
	return h.name ? `${h.name}` : h.kind;
}

export function hitDetail(h: InspectHit): string {
	return (h.detail ?? '').replace(/content-offset [-\d. ]+/, '').trim();
}

export interface Selection {
	page: number;
	chain: InspectHit[];
	idx: number;
}
