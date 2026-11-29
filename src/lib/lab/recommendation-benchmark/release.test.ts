import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHistoryLoader, loadRelease } from './release';
import { SHOWCASE_READER_IDS } from './showcase';
import { BenchmarkFormatError } from './types';

vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_RECOMMENDATION_BENCHMARK_BASE: '/handoff' }
}));

const manifest = {
	schema_version: 5,
	version: 'v7',
	cohort: { readers: 200, history_boundaries: [79, 122, 208] },
	systems: [
		{ id: 'ours', readers: 200 },
		{ id: 'hardcover', readers: 100 },
		{ id: 'chatgpt', readers: 200, prompt: 'Recommend ten books.' }
	],
	populations: [
		{ id: 'all', readers: 200, history_min: 11, history_max: 766 },
		{ id: 'shorter', readers: 100, history_min: 11, history_max: 122 },
		{ id: 'unread_2000', readers: 2000, direct_comparison: false }
	],
	files: {
		summary: 'summary.json',
		readers: 'readers.json',
		histories: 'histories/{id}.json'
	}
};
const row = (system: string, population: string) => ({
	system,
	population,
	users: 1,
	hits: 1,
	hit_rate: 1,
	ci95: [1, 1],
	ci95_method: 'Wilson score interval'
});
const summary = {
	schema_version: 5,
	accuracy: {
		rows: [
			row('ours', 'all'),
			row('chatgpt', 'all'),
			row('hardcover', 'shorter'),
			row('ours', 'unread_2000')
		],
		paired: []
	},
	groups: { history_group: [], unread_2000: { history_group: [] } },
	uncertainty: { method: 'Wilson score interval' }
};
const book = { id: 'B', title: 'T', author: 'A' };
const reader = (id: string) => ({
	id,
	shown_count: 10,
	target: book,
	top_rated: [],
	lists: { ours: [book], hardcover: [book], chatgpt: [book] },
	hit_rank: { ours: 1, hardcover: null, chatgpt: null }
});
/** The whole showcase, in reverse, to show the loader restores the showcase order. */
const readers = [...SHOWCASE_READER_IDS].reverse().map(reader);

function stubFetch(...bodies: unknown[]) {
	const fetcher = vi.fn();
	for (const body of bodies) fetcher.mockResolvedValueOnce(Response.json(body));
	vi.stubGlobal('fetch', fetcher);
	return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

describe('recommendation benchmark release', () => {
	it('follows the release pointer and returns the showcase readers in order', async () => {
		const fetcher = stubFetch({ web_root: 'versions/v7/web' }, manifest, summary, readers);
		const release = await loadRelease();
		expect(release.manifest.version).toBe('v7');
		expect(release.readers.map((r) => r.id)).toEqual(SHOWCASE_READER_IDS);
		expect(fetcher.mock.calls.map((call) => call[0])).toEqual([
			'/handoff/current_release.json',
			'/handoff/versions/v7/web/manifest.json',
			'/handoff/versions/v7/web/summary.json',
			'/handoff/versions/v7/web/readers.json'
		]);
	});

	it('loads the v4 history bands and v3 head-to-head alongside the v4 showcase', async () => {
		const versionedManifest = {
			...manifest,
			schema_version: 6,
			version: 'unread-v4',
			systems: [...manifest.systems, { id: 'unread_v3', readers: 200 }],
			populations: [
				...manifest.populations.slice(0, 2),
				{ id: 'unread_v3_2000', readers: 2000, direct_comparison: false },
				{
					id: 'unread_v4_2000',
					readers: 2000,
					direct_comparison: false,
					history_boundaries: [93, 143, 247]
				}
			]
		};
		const bands = [104, 86, 87, 77].map((hits, index) => ({
			group: `history_q${index + 1}`,
			users: 500,
			hits
		}));
		const archivedBands = [73, 72, 46, 47].map((hits, index) => ({
			group: `history_q${index + 1}`,
			users: 500,
			hits
		}));
		const versionedSummary = {
			...summary,
			schema_version: 6,
			accuracy: {
				rows: [
					...summary.accuracy.rows.slice(1, 3),
					{ ...row('unread_v3', 'unread_v3_2000'), users: 2000, hits: 238 },
					{ ...row('ours', 'unread_v4_2000'), users: 2000, hits: 354 }
				],
				paired: [
					{
						a: 'unread_v3',
						b: 'hardcover',
						population: 'shorter',
						users: 100,
						only_a: 11,
						only_b: 2,
						both: 4,
						p_exact: 0.0224609375
					}
				]
			},
			groups: {
				history_group: [],
				unread_v3_2000: { unread_v3: { history_group: archivedBands } },
				unread_v4_2000: { ours: { history_group: bands } }
			}
		};
		const versionedReaders = readers.map((reader) => {
			const list = Array.from({ length: 10 }, (_, index) => ({ ...book, id: `pick-${index}` }));
			return {
				...reader,
				lists: { ours: list, hardcover: list, chatgpt: list },
				hit_rank: { ...reader.hit_rank, ours: null }
			};
		});
		stubFetch({ version: 'unread-v4' }, versionedManifest, versionedSummary, versionedReaders);
		const release = await loadRelease();
		expect(release.summary.accuracy.paired[0]).toMatchObject({ a: 'unread_v3', users: 100 });
		expect(release.summary.groups.unread_v4_2000?.ours.history_group).toEqual(bands);
		expect(release.summary.groups.unread_v3_2000?.unread_v3.history_group).toEqual(archivedBands);
		expect(release.readers).toHaveLength(25);
	});

	it('rejects an unknown schema', async () => {
		stubFetch({ version: 'v7' }, { ...manifest, schema_version: 99 });
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a release without history boundaries', async () => {
		const noBoundaries = { ...manifest, cohort: { readers: 200 } };
		stubFetch({ version: 'v7' }, noBoundaries);
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a release without the ChatGPT prompt', async () => {
		const noPrompt = {
			...manifest,
			systems: manifest.systems.map((system) => ({ id: system.id, readers: system.readers }))
		};
		stubFetch({ version: 'v7' }, noPrompt);
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a summary without the 2,000-reader history breakdown', async () => {
		const noCohort = { ...summary, groups: { history_group: [] } };
		stubFetch({ version: 'v7' }, manifest, noCohort, readers);
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a row whose own interval is not a Wilson interval', async () => {
		const bootstrapRow = {
			...summary,
			accuracy: {
				...summary.accuracy,
				rows: [
					...summary.accuracy.rows.slice(0, 3),
					{ ...row('ours', 'unread_2000'), ci95_method: 'Stratified user bootstrap' }
				]
			}
		};
		stubFetch({ version: 'v7' }, manifest, bootstrapRow, readers);
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a release whose intervals are not Wilson intervals', async () => {
		const bootstrap = { ...summary, uncertainty: { method: 'stratified bootstrap' } };
		stubFetch({ version: 'v7' }, manifest, bootstrap, readers);
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a summary with a system missing from the accuracy rows', async () => {
		const withoutHardcover = {
			...summary,
			accuracy: { ...summary.accuracy, rows: summary.accuracy.rows.slice(0, 2) }
		};
		stubFetch({ version: 'v7' }, manifest, withoutHardcover, readers);
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a reader file missing a showcase reader', async () => {
		stubFetch({ version: 'v7' }, manifest, summary, readers.slice(1));
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('rejects a showcase reader without a list from every system', async () => {
		const [first, ...rest] = readers;
		const noHardcover = { ...first, lists: { ours: [book], chatgpt: [book] } };
		stubFetch({ version: 'v7' }, manifest, summary, [noHardcover, ...rest]);
		await expect(loadRelease()).rejects.toBeInstanceOf(BenchmarkFormatError);
	});

	it('loads each history once and checks it belongs to the reader', async () => {
		const id = SHOWCASE_READER_IDS[0];
		const fetcher = stubFetch({ version: 'v7' }, manifest, summary, readers, {
			id,
			columns: ['id', 'title', 'author', 'rating'],
			rows: [['B', 'Book', 'Author', 5]]
		});
		const release = await loadRelease();
		const load = createHistoryLoader(release);
		const [first, second] = await Promise.all([load(id), load(id)]);
		expect(first).toBe(second);
		expect(fetcher).toHaveBeenCalledTimes(5);
		expect(fetcher.mock.calls[4][0]).toBe(`/handoff/versions/v7/web/histories/${id}.json`);
	});
});
