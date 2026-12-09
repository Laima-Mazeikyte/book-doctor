import type { LayoutServerLoad } from './$types';
import { createErrorQuoteSeed } from '$lib/copy/errorQuotes';

// Serialized with the document so error quotes agree before and after hydration.
// No URL dependency: ordinary client navigation can reuse this layout data.
export const load: LayoutServerLoad = () => ({
	errorQuoteSeed: createErrorQuoteSeed()
});
