import { env } from '$env/dynamic/public';
import { artifactBase, fetchJson, joinUrl, resolveWebRoot } from '../release';
import {
	ACCURACY_SYSTEM_IDS,
	BenchmarkFormatError,
	POPULATION_IDS,
	SYSTEM_IDS,
	VERSIONED_MODELS_SCHEMA,
	type BenchmarkManifest,
	type BenchmarkSummary,
	type CohortGroupRow,
	type HitRow,
	type Reader,
	type ReaderHistory
} from './types';
import { SHOWCASE_READER_IDS } from './showcase';

const LEGACY_SCHEMA_VERSION = 5;
/** The page names this method under the chart, so a release with another one is rejected. */
const INTERVAL_METHOD = /wilson/i;

export interface Release {
	base: string;
	webRoot: string;
	manifest: BenchmarkManifest;
	summary: BenchmarkSummary;
	/** The showcase readers, in showcase order. */
	readers: Reader[];
}

function fail(message: string): never {
	throw new BenchmarkFormatError(message);
}

function validHistoryBoundaries(boundaries: number[] | undefined): boolean {
	return (
		Array.isArray(boundaries) &&
		boundaries.length === 3 &&
		boundaries.every(
			(value, index) => Number.isFinite(value) && (index === 0 || value > boundaries[index - 1])
		)
	);
}

function validHistoryBands(row: HitRow | undefined, bands: CohortGroupRow[] | undefined): boolean {
	return (
		row != null &&
		Array.isArray(bands) &&
		bands.length === 4 &&
		bands.every(
			(band, index) =>
				band?.group === `history_q${index + 1}` &&
				Number.isSafeInteger(band.users) &&
				band.users > 0 &&
				Number.isSafeInteger(band.hits) &&
				band.hits >= 0 &&
				band.hits <= band.users
		) &&
		bands.reduce((sum, band) => sum + band.users, 0) === row.users &&
		bands.reduce((sum, band) => sum + band.hits, 0) === row.hits
	);
}

export function validateManifest(manifest: BenchmarkManifest): void {
	const versionedModels = manifest?.schema_version === VERSIONED_MODELS_SCHEMA;
	if (!versionedModels && manifest?.schema_version !== LEGACY_SCHEMA_VERSION) {
		fail(`Unsupported manifest schema_version ${manifest?.schema_version}.`);
	}
	const ids = new Set(manifest.systems?.map((system) => system.id));
	for (const id of versionedModels ? ACCURACY_SYSTEM_IDS : SYSTEM_IDS) {
		if (!ids.has(id)) fail(`Manifest does not describe the ${id} system.`);
	}
	if (!manifest.systems.find((system) => system.id === 'chatgpt')?.prompt) {
		fail('Manifest has no ChatGPT prompt.');
	}
	if (!manifest.files?.summary || !manifest.files.readers || !manifest.files.histories) {
		fail('Manifest does not name its data files.');
	}
	if (!manifest.files.histories.includes('{id}')) {
		fail('Manifest history path has no {id} placeholder.');
	}
	if (!Number.isInteger(manifest.cohort?.readers) || manifest.cohort.readers <= 0) {
		fail('Manifest does not report the cohort size.');
	}
	const populationIds = versionedModels
		? ['all', 'shorter', 'unread_v3_2000', 'unread_v4_2000']
		: POPULATION_IDS;
	for (const id of populationIds) {
		if (!manifest.populations?.some((population) => population.id === id)) {
			fail(`Manifest does not describe the ${id} population.`);
		}
	}
	const v4Population = manifest.populations.find(
		(population) => population.id === 'unread_v4_2000'
	);
	if (
		!validHistoryBoundaries(manifest.cohort.history_boundaries) ||
		(versionedModels && !validHistoryBoundaries(v4Population?.history_boundaries))
	) {
		fail('Manifest has no valid history boundaries.');
	}
}

export function validateSummary(summary: BenchmarkSummary, manifest: BenchmarkManifest): void {
	if (summary?.schema_version !== manifest.schema_version) {
		fail(`Unsupported summary schema_version ${summary?.schema_version}.`);
	}
	const rows = summary.accuracy?.rows;
	if (!Array.isArray(rows) || !Array.isArray(summary.accuracy.paired)) {
		fail('Summary has no accuracy rows.');
	}
	const versionedModels = manifest.schema_version === VERSIONED_MODELS_SCHEMA;
	for (const system of versionedModels ? ACCURACY_SYSTEM_IDS : SYSTEM_IDS) {
		if (!rows.some((row) => row.system === system)) fail(`Summary has no ${system} accuracy.`);
	}
	for (const row of rows) {
		if (!manifest.populations.some(({ id }) => id === row.population) || row.users <= 0) {
			fail(`Accuracy row for ${row.system} has no valid population.`);
		}
		if (!Array.isArray(row.ci95) || row.ci95.length !== 2) {
			fail(`Accuracy row for ${row.system} has no interval.`);
		}
		if (!INTERVAL_METHOD.test(row.ci95_method ?? '')) {
			fail(`Accuracy row for ${row.system} does not use Wilson score intervals.`);
		}
	}
	if (!INTERVAL_METHOD.test(summary.uncertainty?.method ?? '')) {
		fail('Summary intervals are not Wilson score intervals.');
	}
	if (!Array.isArray(summary.groups?.history_group)) {
		fail('Summary has no group breakdown.');
	}
	if (versionedModels) {
		const active = rows.find((row) => row.system === 'ours' && row.population === 'unread_v4_2000');
		const historical = rows.find(
			(row) => row.system === 'unread_v3' && row.population === 'unread_v3_2000'
		);
		if (
			!validHistoryBands(active, summary.groups.unread_v4_2000?.ours?.history_group) ||
			!validHistoryBands(historical, summary.groups.unread_v3_2000?.unread_v3?.history_group)
		) {
			fail('Summary has no valid Unread model history breakdown.');
		}
		const opus = rows.find((row) => row.system === 'opus55' && row.population === 'opus_490');
		if (opus && !validHistoryBands(opus, summary.groups.opus_490?.opus55?.history_group)) {
			fail('Summary has no valid pooled Opus history breakdown.');
		}
		return;
	}
	if (!Array.isArray(summary.groups.unread_2000?.history_group)) {
		fail('Summary has no history breakdown for the 2,000-reader cohort.');
	}
}

/**
 * The reader file holds the showcase readers. Returns them in showcase order, each with a hidden
 * book and a list from every system.
 */
export function showcaseReaders(readers: Reader[], schemaVersion: number): Reader[] {
	if (!Array.isArray(readers)) fail('Reader file is not a list.');
	const byId = new Map(readers.map((reader) => [reader.id, reader]));
	return SHOWCASE_READER_IDS.map((id) => {
		const reader = byId.get(id);
		if (!reader) fail(`Reader file has no ${id}.`);
		if (!reader.target?.id || SYSTEM_IDS.some((system) => !reader.lists?.[system]?.length)) {
			fail(`Reader ${id} is incomplete.`);
		}
		if (schemaVersion === VERSIONED_MODELS_SCHEMA) {
			const shortList = SYSTEM_IDS.find((system) => reader.lists[system].length !== 10);
			if (shortList) fail(`Reader ${id} has an invalid ${shortList} list length.`);
			const rank = reader.lists.ours.findIndex((book) => book.id === reader.target.id) + 1;
			if (reader.hit_rank?.ours !== (rank || null))
				fail(`Reader ${id} has an invalid Unread rank.`);
		}
		return reader;
	});
}

export async function loadRelease(): Promise<Release> {
	// Served from Supabase Storage only; there is no local fallback.
	const base = artifactBase(env.PUBLIC_RECOMMENDATION_BENCHMARK_BASE, '');
	if (!base) {
		throw new Error(
			'PUBLIC_RECOMMENDATION_BENCHMARK_BASE is required; the benchmark is served from Supabase Storage.'
		);
	}
	const webRoot = await resolveWebRoot(base);
	const manifest = await fetchJson<BenchmarkManifest>(joinUrl(base, webRoot, 'manifest.json'));
	validateManifest(manifest);
	const [summary, readers] = await Promise.all([
		fetchJson<BenchmarkSummary>(joinUrl(base, webRoot, manifest.files.summary)),
		fetchJson<Reader[]>(joinUrl(base, webRoot, manifest.files.readers))
	]);
	validateSummary(summary, manifest);
	return {
		base,
		webRoot,
		manifest,
		summary,
		readers: showcaseReaders(readers, manifest.schema_version)
	};
}

/** Full histories are only fetched when a reader asks to see one; each loads once. */
export function createHistoryLoader(release: Release) {
	const cache = new Map<string, Promise<ReaderHistory>>();
	return (readerId: string): Promise<ReaderHistory> => {
		let load = cache.get(readerId);
		if (!load) {
			const path = release.manifest.files.histories.replace('{id}', encodeURIComponent(readerId));
			load = fetchJson<ReaderHistory>(joinUrl(release.base, release.webRoot, path)).then(
				(history) => {
					if (history.id !== readerId || !Array.isArray(history.rows)) {
						throw new BenchmarkFormatError(`History for ${readerId} is malformed.`);
					}
					return history;
				}
			);
			load.catch(() => cache.delete(readerId));
			cache.set(readerId, load);
		}
		return load;
	};
}
