/** Line-delimited files: every line is one object without anything around it, so git shows changes object by object. */

export type Geometry =
	| { type: 'Point'; coordinates: number[] }
	| { type: 'LineString'; coordinates: number[][] }
	| { type: 'Polygon'; coordinates: number[][][] }
	| { type: 'MultiPolygon'; coordinates: number[][][][] };

/** One line of a .geojsonl file. */
export interface Line {
	type: 'Feature';
	id?: number | string;
	properties: Record<string, any>;
	/** Nothing if a correction only changes properties. */
	geometry: Geometry | null;
}

/** Calls `use` with every object, and says in which line there was an error. */
export function parseLines<T = any>(text: string, file: string, use: (data: any) => T = (data) => data): T[] {
	return text.split('\n').flatMap((line, i): T[] => {
		// Some programs put a control character in front of every line.
		const json = line.replace(/^[\uFEFF\x1e]/, '').trim();
		if (!json) return [];
		try {
			return [use(JSON.parse(json))];
		} catch (error) {
			const text = error instanceof SyntaxError ? 'this is not a complete JSON object. Every line has to be one.' : (error as Error).message;
			throw new Error(`${file}, line ${i + 1}: ${text}`);
		}
	});
}

export const formatLines = (list: unknown[]) => list.map((item) => `${JSON.stringify(item)}\n`).join('');

/** Applies `change` to every position of a geometry. */
export function changePositions(geometry: Geometry, change: (position: number[]) => number[]): Geometry {
	const walk = (c: any): any => (typeof c[0] === 'number' ? change(c) : c.map(walk));
	return { type: geometry.type, coordinates: walk(geometry.coordinates) } as Geometry;
}
