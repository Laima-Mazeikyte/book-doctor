import type { Badge, RecognitionReceipt, RecognitionStatus } from './types';
import { t } from '$lib/copy';

export interface RankingEntry {
	index: number;
	place: number;
	name: string;
	score: string;
	badges: Badge[];
	books: number;
	recognitions: number;
}

export interface SelectedAuthorSnapshot {
	index: number;
	name: string;
	place: number;
	score: string;
	values: number[];
	badges: Badge[];
}

export interface ContributionSegment {
	feature: string;
	label: string;
	value: number;
	colour: string;
}

export interface RecognitionWork {
	title: string | null;
	receipts: RecognitionReceipt[];
}

/** User-facing status copy for the compact recognition receipt list. */
export function recognitionStatusLabel(status: RecognitionStatus): string {
	return t(`lab.authorProminence.detail.recognitionStatus.${status}`);
}

/** Remove exact duplicate receipts and group by first-seen work without reordering receipts. */
export function groupRecognitionReceipts(
	receipts: readonly RecognitionReceipt[]
): RecognitionWork[] {
	const seen = new Set<string>();
	const grouped = new Map<string, RecognitionWork>();
	for (const receipt of receipts) {
		const key = JSON.stringify([
			receipt.workTitle,
			receipt.awardName,
			receipt.year,
			receipt.status,
			receipt.rank
		]);
		if (seen.has(key)) continue;
		seen.add(key);
		const groupKey = JSON.stringify([receipt.rank, receipt.workTitle]);
		let work = grouped.get(groupKey);
		if (!work) {
			work = { title: receipt.workTitle, receipts: [] };
			grouped.set(groupKey, work);
		}
		work.receipts.push(receipt);
	}
	return Array.from(grouped.values());
}

export function formatPeakPercentage(weight: number): string {
	return `${Math.round(weight * 100)}%`;
}
