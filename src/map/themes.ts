import type { OsmOptions } from '@versatiles/style';
import { CATEGORIES, type Category } from '../venue/format.ts';
import type { Pattern } from './patterns.ts';

export type Mode = 'light' | 'dark';

/** A colour scheme covers the base map, the venue and the controls. All colours are #rrggbb, only lines can be transparent. */
export interface Scheme {
	basemap: Pick<OsmOptions, 'theme' | 'recolor'>;
	map: {
		ground: string;
		hall: string;
		wall: string;
		room: string;
		roomLine: string;
		area: string;
		areaLine: string;
		obstacle: string;
		obstacleLine: string;
		hole: string;
		stairs: string;
		text: string;
		halo: string;
		icon: string;
		iconInk: string;
		selected: string;
		categories: Record<Category, { fill: string; icon: string }>;
		/** Drawn over the fill, for schemes with too few colours. */
		patterns?: Record<Category, Pattern>;
		/** Everything that nobody can enter is filled, so that walls need no thick lines. Outdoor areas are like rooms. */
		solid?: true;
		/** Places have the colours that c3nav gives them. Without one, the place below is visible. */
		c3nav?: true;
	};
	ui: { surface: string; ink: string; muted: string; line: string; hover: string; accent: string; onAccent: string };
}

export interface Theme {
	id: string;
	name: string;
	/** Font of the controls, if it is not the system's. */
	font?: string;
	light: Scheme;
	dark: Scheme;
}

const HUES: Record<Category, number> = {
	help: 12, medical: 352, stage: 258, sessions: 145, social: 312, food: 85, service: 205,
	toilet: 46, project: 28, assembly: 176, team: 230, transit: 195, quiet: 222,
};
/** Places that matter less to visitors, or that cover a lot of the map, get less colour. */
const STRENGTH: Partial<Record<Category, number>> = { assembly: 0.4, team: 0.15, transit: 0.3 };

/** `share` of the second colour in the first one. */
export function mix(a: string, b: string, share: number): string {
	const channel = (color: string, i: number) => parseInt(color.slice(i, i + 2), 16);
	return `#${[1, 3, 5].map((i) => Math.round(channel(a, i) * (1 - share) + channel(b, i) * share).toString(16).padStart(2, '0')).join('')}`;
}

function hsl(h: number, s: number, l: number): string {
	const a = (s * Math.min(l, 100 - l)) / 100;
	const channel = (n: number) => {
		const k = (n + h / 30) % 12;
		const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return Math.round(value * 2.55).toString(16).padStart(2, '0');
	};
	return `#${channel(0)}${channel(8)}${channel(4)}`;
}

type Categories = Scheme['map']['categories'];
const perCategory = (color: (c: Category) => Categories[Category]) =>
	Object.fromEntries(CATEGORIES.map((c) => [c, color(c)])) as Categories;

/** Saturation and lightness of the areas and the icons, in percent. */
function colorful(fill: [number, number], icon: [number, number]): Categories {
	return perCategory((c) => {
		const strength = STRENGTH[c] ?? 1;
		return { fill: hsl(HUES[c], fill[0] * strength, fill[1]), icon: hsl(HUES[c], icon[0] * strength, icon[1]) };
	});
}

/** From quiet to eye-catching, for themes with a single hue. */
const RANKS: Category[] = [
	'team', 'transit', 'assembly', 'quiet', 'toilet', 'project', 'service',
	'food', 'sessions', 'social', 'help', 'stage', 'medical',
];

/** One hue in many shades. Each pair is the lightness of the quietest and of the most eye-catching category. */
function monochrome(hue: number, saturation: number, fill: [number, number], icon: [number, number]): Categories {
	return perCategory((c) => {
		const rank = RANKS.indexOf(c) / (RANKS.length - 1);
		const shade = ([from, to]: [number, number]) => from + (to - from) * rank;
		return { fill: hsl(hue, saturation, shade(fill)), icon: hsl(hue, saturation, shade(icon)) };
	});
}

/** The street map without its own colours, faded towards the background of the scheme. */
function faded(mode: Mode, color: string, amount: number): Scheme['basemap'] {
	return { theme: mode === 'dark' ? 'gray-dark' : 'gray', recolor: { saturate: -1, blend: { color, amount } } };
}

/** c3nav's colours of the places. Some categories contain several of its groups, then this is the most common one. */
const C3NAV: Record<Category, string> = {
	help: '#ffb0af', medical: '#e7514d', stage: '#d3ccff', sessions: '#a0f998', social: '#d3abe3', food: '#c9eddb', service: '#99ceff',
	toilet: '#faf0c7', project: '#ffddba', assembly: '#e6e6e6', team: '#d6d6d6', transit: '#00ffff', quiet: '#398cd9',
};
/** The same hue with another saturation and lightness, both in percent. Greys stay grey. */
function shade(color: string, saturation: number, lightness: number): string {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
	const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
	if (max === min) return hsl(0, 0, lightness);
	const hue = max === r ? (g - b) / (max - min) : max === g ? 2 + (b - r) / (max - min) : 4 + (r - g) / (max - min);
	return hsl((hue * 60 + 360) % 360, saturation, lightness);
}

/** Eight rows of eight dots for each category, from quiet to eye-catching. */
const DITHER: Record<Category, number[]> = {
	team: [0x80, 0, 0, 0, 0x08, 0, 0, 0],
	quiet: [0, 0x22, 0, 0, 0, 0x22, 0, 0],
	assembly: [0x88, 0, 0x22, 0, 0x88, 0, 0x22, 0],
	transit: [0xff, 0, 0, 0, 0xff, 0, 0, 0],
	toilet: [0xff, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80],
	project: [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80],
	service: [0x88, 0x44, 0x22, 0x11, 0x88, 0x44, 0x22, 0x11],
	food: [0x88, 0x88, 0x88, 0x88, 0x88, 0x88, 0x88, 0x88],
	sessions: [0x10, 0x38, 0x10, 0, 0x01, 0x83, 0x01, 0],
	help: [0x81, 0x42, 0x24, 0x18, 0x18, 0x24, 0x42, 0x81],
	social: [0x11, 0x22, 0x44, 0x88, 0x11, 0x22, 0x44, 0x88],
	stage: [0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55],
	medical: [0x18, 0x18, 0x18, 0xff, 0xff, 0x18, 0x18, 0x18],
};
const dithered = (ink: (c: Category) => string) =>
	Object.fromEntries(CATEGORIES.map((c) => [c, { rows: DITHER[c], ink: ink(c) }])) as Record<Category, Pattern>;

const [BLACK, WHITE, CYAN, MAGENTA] = ['#000000', '#ffffff', '#55ffff', '#ff55ff'];
/** CGA palette 1 has only four colours, so the categories share them. */
const CGA_MAGENTA: Category[] = ['stage', 'social', 'help', 'medical', 'project'];
const cgaInk = (c: Category) => (CGA_MAGENTA.includes(c) ? MAGENTA : CYAN);

const TERMINAL = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

export const themes: Theme[] = [
	{
		id: 'standard', name: 'Standard',
		light: {
			basemap: faded('light', '#f3f3f5', 0.55),
			map: {
				ground: '#f0f0f2', hall: '#fbfbfd', wall: '#50505f', room: '#ffffff', roomLine: '#c4c4cf',
				area: '#f4f4f8', areaLine: '#c9c9d4', obstacle: '#dadae2', obstacleLine: '#bcbcc8',
				hole: '#e4e4ea', stairs: '#a3a3b0', text: '#22222c', halo: '#ffffff', icon: '#5c5c6b', iconInk: '#ffffff',
				selected: '#5b21d6', categories: colorful([85, 88], [60, 38]),
			},
			ui: { surface: '#ffffff', ink: '#22222c', muted: '#62626f', line: '#dcdce4', hover: '#f0edfb', accent: '#5b21d6', onAccent: '#ffffff' },
		},
		dark: {
			basemap: faded('dark', '#131318', 0.55),
			map: {
				ground: '#131318', hall: '#1f1f27', wall: '#9a9aae', room: '#262630', roomLine: '#454554',
				area: '#2e2e3a', areaLine: '#4a4a5a', obstacle: '#41414f', obstacleLine: '#565667',
				hole: '#17171d', stairs: '#6a6a7c', text: '#f0f0f5', halo: '#17171d', icon: '#b4b4c4', iconInk: '#15151b',
				selected: '#b79cff', categories: colorful([42, 25], [70, 70]),
			},
			ui: { surface: '#22222b', ink: '#f0f0f5', muted: '#a9a9ba', line: '#3b3b49', hover: '#32323f', accent: '#b79cff', onAccent: '#1a1030' },
		},
	},
	{
		// The light map has the colours of c3nav's map images, and the controls those of its "40C3" themes. c3nav has no
		// dark map, so that one is made from the same hues.
		id: 'c3nav', name: 'c3nav', font: `Hack, ${TERMINAL}`,
		light: {
			basemap: faded('light', '#dcdcdc', 1),
			map: {
				ground: '#dcdcdc', hall: '#aaaaaa', wall: '#666666', room: '#efefef', roomLine: '#666666',
				area: '#efefef', areaLine: 'transparent', obstacle: '#b7b7b7', obstacleLine: '#8c8c8c',
				hole: '#bebebe', stairs: '#8c8c8c', text: '#031202', halo: '#ffffff', icon: '#584744', iconInk: '#ffffff',
				selected: '#3b5831', solid: true, c3nav: true,
				categories: perCategory((c) => ({ fill: C3NAV[c], icon: shade(C3NAV[c], 45, 32) })),
			},
			ui: { surface: '#dfeed5', ink: '#031202', muted: '#4a5f41', line: '#a9c4a0', hover: '#cbe2bd', accent: '#3b5831', onAccent: '#ffffff' },
		},
		dark: {
			basemap: faded('dark', '#0f120e', 1),
			map: {
				ground: '#0f120e', hall: '#363b34', wall: '#8b9487', room: '#1c201b', roomLine: '#8b9487',
				area: '#1c201b', areaLine: 'transparent', obstacle: '#454b42', obstacleLine: '#636b5f',
				hole: '#0f120e', stairs: '#6c7468', text: '#f1f7ec', halo: '#0f120e', icon: '#b6c4ae', iconInk: '#0f120e',
				selected: '#75b54b', solid: true,
				categories: perCategory((c) => (c === 'assembly' ? { fill: '#282d26', icon: '#a9b8a2' } : { fill: shade(C3NAV[c], 38, 26), icon: shade(C3NAV[c], 60, 74) })),
			},
			ui: { surface: '#031202', ink: '#dfeed5', muted: '#8fb893', line: '#3b5831', hover: '#17330f', accent: '#75b54b', onAccent: '#031202' },
		},
	},
	{
		id: 'contrast', name: 'High contrast',
		light: {
			basemap: faded('light', '#ffffff', 0.7),
			map: {
				ground: '#ffffff', hall: '#ffffff', wall: '#000000', room: '#ffffff', roomLine: '#4a4a4a',
				area: '#ffffff', areaLine: '#4a4a4a', obstacle: '#c8c8c8', obstacleLine: '#5e5e5e',
				hole: '#d6d6d6', stairs: '#3c3c3c', text: '#000000', halo: '#ffffff', icon: '#000000', iconInk: '#ffffff',
				selected: '#b3005e', categories: colorful([100, 82], [100, 22]),
			},
			ui: { surface: '#ffffff', ink: '#000000', muted: '#3c3c3c', line: '#000000', hover: '#ffe9a8', accent: '#00327d', onAccent: '#ffffff' },
		},
		dark: {
			basemap: faded('dark', '#000000', 0.7),
			map: {
				ground: '#000000', hall: '#000000', wall: '#ffffff', room: '#000000', roomLine: '#b4b4b4',
				area: '#000000', areaLine: '#b4b4b4', obstacle: '#4a4a4a', obstacleLine: '#a0a0a0',
				hole: '#303030', stairs: '#c8c8c8', text: '#ffffff', halo: '#000000', icon: '#ffffff', iconInk: '#000000',
				selected: '#ffe600', categories: colorful([90, 20], [100, 78]),
			},
			ui: { surface: '#000000', ink: '#ffffff', muted: '#d0d0d0', line: '#ffffff', hover: '#3a3500', accent: '#ffe600', onAccent: '#000000' },
		},
	},
	{
		id: 'neon', name: 'Neon',
		light: {
			basemap: faded('light', '#faf7ff', 0.6),
			map: {
				ground: '#f8f5ff', hall: '#fdfcff', wall: '#e0007f', room: '#ffffff', roomLine: '#a8d8e6',
				area: '#f3f9fd', areaLine: '#9fd2e2', obstacle: '#cfe6f0', obstacleLine: '#a6cbdb',
				hole: '#ece6f8', stairs: '#5fb0c8', text: '#1c0a33', halo: '#ffffff', icon: '#3a0ca3', iconInk: '#ffffff',
				selected: '#007c9e', categories: colorful([100, 84], [100, 28]),
			},
			ui: { surface: '#ffffff', ink: '#1c0a33', muted: '#65557c', line: '#e6d6f5', hover: '#ffe8f5', accent: '#d10076', onAccent: '#ffffff' },
		},
		dark: {
			basemap: faded('dark', '#07040d', 0.75),
			map: {
				ground: '#07040d', hall: '#0d0818', wall: '#ff2fa8', room: '#120c20', roomLine: '#1d5a70',
				area: '#171029', areaLine: '#24506a', obstacle: '#26304a', obstacleLine: '#355070',
				hole: '#07040d', stairs: '#3f8aa5', text: '#fdf4ff', halo: '#07040d', icon: '#7fe9ff', iconInk: '#07040d',
				selected: '#00e5ff', categories: colorful([85, 20], [100, 68]),
			},
			ui: { surface: '#120b20', ink: '#fdf4ff', muted: '#b9a6cc', line: '#3b2560', hover: '#2a1740', accent: '#ff5cbb', onAccent: '#24000f' },
		},
	},
	{
		id: 'matrix', name: 'Matrix', font: TERMINAL,
		light: {
			// Continuous paper from a line printer.
			basemap: faded('light', '#eef6ea', 0.65),
			map: {
				ground: '#ebf4e7', hall: '#f7fbf4', wall: '#0a5c1f', room: '#fbfef9', roomLine: '#a9ccac',
				area: '#eff7ec', areaLine: '#a9ccac', obstacle: '#cfe3cd', obstacleLine: '#a5c6a6',
				hole: '#dcebd8', stairs: '#79aa80', text: '#04260c', halo: '#fbfef9', icon: '#0a5c1f', iconInk: '#ffffff',
				selected: '#04260c', categories: monochrome(132, 50, [92, 72], [36, 18]),
			},
			ui: { surface: '#fbfef9', ink: '#04260c', muted: '#3d6547', line: '#bcd8bd', hover: '#e0f0dc', accent: '#0a5c1f', onAccent: '#ffffff' },
		},
		dark: {
			basemap: faded('dark', '#000500', 0.75),
			map: {
				ground: '#000500', hall: '#010a03', wall: '#00ff41', room: '#021006', roomLine: '#0b5a20',
				area: '#04170a', areaLine: '#0d4f1f', obstacle: '#0c3216', obstacleLine: '#146028',
				hole: '#000500', stairs: '#178a37', text: '#d2ffdc', halo: '#000500', icon: '#00d936', iconInk: '#000500',
				selected: '#eaffee', categories: monochrome(133, 90, [8, 26], [42, 74]),
			},
			ui: { surface: '#021006', ink: '#c8ffd4', muted: '#5fc97a', line: '#0d4f1f', hover: '#06260e', accent: '#00ff41', onAccent: '#001a06' },
		},
	},
	{
		id: 'bw', name: 'Black & white',
		light: {
			basemap: faded('light', WHITE, 0.75),
			map: {
				ground: WHITE, hall: WHITE, wall: BLACK, room: WHITE, roomLine: BLACK, area: WHITE, areaLine: BLACK,
				obstacle: WHITE, obstacleLine: BLACK, hole: WHITE, stairs: BLACK, text: BLACK, halo: WHITE,
				icon: BLACK, iconInk: WHITE, selected: BLACK,
				categories: perCategory(() => ({ fill: WHITE, icon: BLACK })), patterns: dithered(() => BLACK),
			},
			ui: { surface: WHITE, ink: BLACK, muted: BLACK, line: BLACK, hover: '#dddddd', accent: BLACK, onAccent: WHITE },
		},
		dark: {
			basemap: faded('dark', BLACK, 0.75),
			map: {
				ground: BLACK, hall: BLACK, wall: WHITE, room: BLACK, roomLine: WHITE, area: BLACK, areaLine: WHITE,
				obstacle: BLACK, obstacleLine: WHITE, hole: BLACK, stairs: WHITE, text: WHITE, halo: BLACK,
				icon: WHITE, iconInk: BLACK, selected: WHITE,
				categories: perCategory(() => ({ fill: BLACK, icon: WHITE })), patterns: dithered(() => WHITE),
			},
			ui: { surface: BLACK, ink: WHITE, muted: WHITE, line: WHITE, hover: '#333333', accent: WHITE, onAccent: BLACK },
		},
	},
	{
		id: 'cga', name: 'CGA', font: TERMINAL,
		light: {
			basemap: faded('light', WHITE, 0.75),
			map: {
				ground: WHITE, hall: WHITE, wall: BLACK, room: WHITE, roomLine: BLACK, area: WHITE, areaLine: BLACK,
				obstacle: WHITE, obstacleLine: BLACK, hole: CYAN, stairs: BLACK, text: BLACK, halo: WHITE,
				icon: WHITE, iconInk: BLACK, selected: MAGENTA,
				categories: perCategory((c) => ({ fill: WHITE, icon: cgaInk(c) })), patterns: dithered(cgaInk),
			},
			ui: { surface: WHITE, ink: BLACK, muted: BLACK, line: BLACK, hover: CYAN, accent: BLACK, onAccent: CYAN },
		},
		dark: {
			basemap: faded('dark', BLACK, 0.75),
			map: {
				ground: BLACK, hall: BLACK, wall: CYAN, room: BLACK, roomLine: CYAN, area: BLACK, areaLine: CYAN,
				obstacle: BLACK, obstacleLine: WHITE, hole: BLACK, stairs: WHITE, text: WHITE, halo: BLACK,
				icon: WHITE, iconInk: BLACK, selected: MAGENTA,
				categories: perCategory((c) => ({ fill: BLACK, icon: cgaInk(c) })), patterns: dithered(cgaInk),
			},
			ui: { surface: BLACK, ink: WHITE, muted: CYAN, line: CYAN, hover: '#333333', accent: MAGENTA, onAccent: BLACK },
		},
	},
];

export interface Choice {
	theme: Theme;
	/** "auto" follows the system. */
	mode: Mode | 'auto';
}

const STORAGE_KEY = '40c3nav-colours';
const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)');

export function savedChoice(): Choice {
	let stored: string[] = [];
	try {
		stored = (localStorage.getItem(STORAGE_KEY) ?? '').split(' ');
	} catch {
		// Storage can be blocked.
	}
	const [id, mode] = stored;
	return {
		theme: themes.find((t) => t.id === id) ?? themes[0],
		mode: mode === 'light' || mode === 'dark' ? mode : 'auto',
	};
}

export function saveChoice({ theme, mode }: Choice): void {
	try {
		localStorage.setItem(STORAGE_KEY, `${theme.id} ${mode}`);
	} catch {
		// Without storage, the choice lasts until the page is closed.
	}
}

export function resolveMode(choice: Choice): Mode {
	if (choice.mode !== 'auto') return choice.mode;
	return systemDark().matches ? 'dark' : 'light';
}

export function onSystemChange(run: () => void): void {
	systemDark().addEventListener('change', run);
}

export function applyToPage(theme: Theme, mode: Mode): void {
	const root = document.documentElement;
	const scheme = theme[mode];
	for (const [name, color] of Object.entries(scheme.ui)) root.style.setProperty(`--${name}`, color);
	root.style.setProperty('--ground', scheme.map.ground);
	// The colour behind the clock, if the map was opened from the home screen.
	document.querySelector('meta[name="theme-color"]')?.setAttribute('content', scheme.map.ground);
	root.style.setProperty('--font', theme.font ?? 'system-ui, sans-serif');
	root.style.colorScheme = mode;
}
