import { withTimeout } from '$lib/requests/timeout';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/public';
import { ensureAnonymousSessionStarted } from '$lib/auth/anonymous-session';
import type { DirectionalityStatus } from './types';

/**
 * Arbitrary two-author comparisons, computed on demand by the private backend.
 *
 * The static handoff only carries the 419,172 pairs that survived global selection — barely
 * one pair in 1,400 of the catalogue — so a reader picking two authors at random almost never
 * hit one. This function answers any pair by intersecting reader sets server-side.
 *
 * Reader memberships never leave the database. `private.compare_authors` returns aggregates
 * only, and the `private` schema is deliberately outside the Data API: this must always go
 * through the Edge Function, never through a browser table query.
 *
 * The two tiers of answer are not interchangeable. `validated_relationship.present`
 * identifies which tier the pair belongs to:
 *
 * - **release** — the pair is in the release's held-out analysis, so its q-values are
 *   globally multiple-testing corrected and its directionality verdict is authoritative.
 * - **on_demand** — computed for this request. There is a p-value but `q_value` is null and
 *   nothing is corrected for the millions of pairs that could have been asked for instead.
 *   The backend also decides whether there is enough information for a usable comparison.
 */

/** Overridable so a local `supabase functions serve` can be pointed at without a rebuild. */
export const COMPARE_AUTHORS_FUNCTION =
	env.PUBLIC_AUTHOR_COMPARISON_FUNCTION?.trim() || 'compare-authors';

export type ComparisonMode = 'release' | 'on_demand';

/** Display states derived from backend eligibility and selection flags. */
export type ComparisonDisplayState =
	| 'validated'
	| 'evidence_threshold_not_met'
	| 'on_demand_not_formally_validated'
	| 'not_enough_data';

export const DISPLAY_STATE_COPY_KEYS: Record<ComparisonDisplayState, string> = {
	validated: 'validated',
	evidence_threshold_not_met: 'evidenceThresholdNotMet',
	on_demand_not_formally_validated: 'onDemandNotFormallyValidated',
	not_enough_data: 'notEnoughData'
};

/** `directionality_status` as the backend spells it, mapped onto the packed codes. */
const STATUS_CODES: Record<string, DirectionalityStatus> = {
	unresolved: 0,
	reciprocal: 1,
	reliably_one_sided_a_to_b: 2,
	reliably_one_sided_b_to_a: 3,
	opposing: 4
};

interface EdgeDirection {
	like_rate: number | null;
	baseline_rate: number | null;
	rate_difference: number | null;
	rate_difference_ci_lower: number | null;
	rate_difference_ci_upper: number | null;
	log_odds_ratio: number | null;
	evidence_score: number | null;
	p_value: number | null;
	q_value: number | null;
	eligible_for_production_test: boolean;
}

interface EdgeValidated {
	present: boolean;
	source: string;
	directionality_status: string;
	a_to_b_selected?: boolean;
	b_to_a_selected?: boolean;
	a_to_b_q_value?: number | null;
	b_to_a_q_value?: number | null;
	asymmetry_q_value?: number | null;
}

interface EdgeResponse {
	schema_version: number;
	dataset_version: string;
	author_a: { author_id: number; author_name: string };
	author_b: { author_id: number; author_name: string };
	a_to_b: EdgeDirection;
	b_to_a: EdgeDirection;
	validated_relationship: EdgeValidated;
	error?: string;
}

/** One pair, in the shape the panel already renders, plus which tier it came from. */
export interface PairComparison {
	mode: ComparisonMode;
	/** Only meaningful in release mode; a dynamic result makes no directional claim. */
	status: DirectionalityStatus | null;
	self: ComparisonDirectionEstimate;
	reverse: ComparisonDirectionEstimate;
	datasetVersion: string;
}

export class ComparisonError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ComparisonError';
	}
}

/** The artifact stores −log10(q); the backend returns q itself. */
function negLog10(q: number | null | undefined): number | null {
	if (q === null || q === undefined || !Number.isFinite(q) || q <= 0) return null;
	return -Math.log10(q);
}

function finiteOrNull(value: number | null | undefined): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export interface ComparisonDirectionEstimate {
	selected: boolean;
	mode: ComparisonMode;
	displayState: ComparisonDisplayState;
	rateDifference: number | null;
	ciLower: number | null;
	ciUpper: number | null;
	logOddsRatio: number | null;
	evidenceScore: number | null;
	pValue: number | null;
	negLog10Q: number | null;
	likeRate: number | null;
	baselineRate: number | null;
}

function toEstimate(
	direction: EdgeDirection,
	mode: ComparisonMode,
	selected: boolean,
	qValue: number | null | undefined
): ComparisonDirectionEstimate {
	// Match the display rules without recalculating eligibility or statistical thresholds.
	let displayState: ComparisonDisplayState;
	if (!direction.eligible_for_production_test) {
		displayState = 'not_enough_data';
	} else if (mode === 'release') {
		displayState = selected ? 'validated' : 'evidence_threshold_not_met';
	} else {
		displayState = 'on_demand_not_formally_validated';
	}
	return {
		selected,
		mode,
		displayState,
		rateDifference: finiteOrNull(direction.rate_difference),
		ciLower: finiteOrNull(direction.rate_difference_ci_lower),
		ciUpper: finiteOrNull(direction.rate_difference_ci_upper),
		logOddsRatio: finiteOrNull(direction.log_odds_ratio),
		evidenceScore: finiteOrNull(direction.evidence_score),
		pValue: finiteOrNull(direction.p_value),
		negLog10Q: negLog10(qValue),
		likeRate: finiteOrNull(direction.like_rate),
		baselineRate: finiteOrNull(direction.baseline_rate)
	};
}

/**
 * Compare two authors through the Edge Function.
 * IDs are local to the loaded map release. Validate the ordered identities before rendering.
 */
export async function compareAuthorsEdge(
	supabase: SupabaseClient,
	a: { id: number; name: string },
	b: { id: number; name: string },
	webRoot: string
): Promise<PairComparison> {
	const mapVersion = /(?:^|\/)versions\/([A-Za-z0-9][A-Za-z0-9._-]{0,79})\/web\/?$/.exec(
		webRoot
	)?.[1];
	if (!mapVersion) {
		throw new ComparisonError('Could not identify the loaded Author Map release');
	}
	return withTimeout(async (signal) => {
		const sessionReady = await ensureAnonymousSessionStarted();
		if (!sessionReady) {
			throw new ComparisonError('Could not establish an authenticated session');
		}

		signal.throwIfAborted();
		const { data, error } = await supabase.functions.invoke(COMPARE_AUTHORS_FUNCTION, {
			body: { author_a_id: a.id, author_b_id: b.id, map_version: mapVersion },
			signal
		});

		if (error) {
			throw new ComparisonError(error.message || `${COMPARE_AUTHORS_FUNCTION} request failed`);
		}

		const payload = data as EdgeResponse | null;
		if (!payload || typeof payload !== 'object') {
			throw new ComparisonError(`${COMPARE_AUTHORS_FUNCTION} returned no result`);
		}
		if (typeof payload.error === 'string' && payload.error.trim()) {
			throw new ComparisonError(payload.error);
		}
		if (!payload.a_to_b || !payload.b_to_a) {
			throw new ComparisonError(`${COMPARE_AUTHORS_FUNCTION} returned an unexpected shape`);
		}

		const validated = payload.validated_relationship;
		if (validated?.source !== mapVersion) {
			throw new ComparisonError('The comparison dataset does not match the loaded Author Map');
		}
		if (
			payload.author_a?.author_id !== a.id ||
			payload.author_a.author_name !== a.name ||
			payload.author_b?.author_id !== b.id ||
			payload.author_b.author_name !== b.name
		) {
			throw new ComparisonError('The comparison returned different authors');
		}
		const isRelease = validated.present === true;
		const mode: ComparisonMode = isRelease ? 'release' : 'on_demand';

		return {
			mode,
			status: isRelease ? (STATUS_CODES[validated.directionality_status] ?? null) : null,
			self: toEstimate(
				payload.a_to_b,
				mode,
				isRelease ? validated.a_to_b_selected === true : false,
				isRelease ? validated.a_to_b_q_value : null
			),
			reverse: toEstimate(
				payload.b_to_a,
				mode,
				isRelease ? validated.b_to_a_selected === true : false,
				isRelease ? validated.b_to_a_q_value : null
			),
			datasetVersion: payload.dataset_version
		};
	});
}
