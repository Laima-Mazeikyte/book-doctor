export function createErrorQuoteSeed(): number {
	return Math.floor(Math.random() * 0x1_0000_0000);
}

/** A refresh gets a new seed. Each path gets a stable quote for that seed. */
export function errorQuote(quotes: readonly string[], seed: number, pathname: string): string {
	let hash = seed >>> 0;
	for (const character of pathname) {
		hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619) >>> 0;
	}
	return quotes[hash % quotes.length];
}
