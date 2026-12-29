/** Eight rows of eight dots; the highest bit is on the left. */
export interface Pattern {
	rows: number[];
	/** #rrggbb */
	ink: string;
}

const DOTS = 8;
/** Image pixels per dot. The images have two pixels per CSS pixel, so a dot is one CSS pixel. */
const SCALE = 2;

/** An image that MapLibre can repeat, transparent between the dots. Without a pattern, it is empty. */
export function patternImage(pattern?: Pattern): { width: number; height: number; data: Uint8Array } {
	const size = DOTS * SCALE;
	const data = new Uint8Array(size * size * 4);
	if (pattern) {
		const ink = [1, 3, 5].map((i) => parseInt(pattern.ink.slice(i, i + 2), 16));
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				const row = pattern.rows[Math.floor(y / SCALE)];
				if (row & (0x80 >> Math.floor(x / SCALE))) data.set([...ink, 255], (y * size + x) * 4);
			}
		}
	}
	return { width: size, height: size, data };
}

/** The same pattern as an SVG path, one unit per dot. */
export function patternPath({ rows }: Pattern): string {
	return rows
		.flatMap((row, y) => Array.from({ length: DOTS }, (_, x) => (row & (0x80 >> x) ? `M${x} ${y}h1v1h-1z` : '')))
		.join('');
}
