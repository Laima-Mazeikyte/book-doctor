import { errorQuote } from './errorQuotes';

/** Asterisks mark inline emphasis. */
export const UNAVAILABLE_QUOTES = [
	'We’d recommend a book on patience, but that’s the part that’s down.',
	'Everyone’s on the same page. That’s the problem.',
	'We asked the server. It would prefer not to.',
	'Suggested reading while you wait: your other 47 tabs.',
	'Current server load: *War and Peace*. In hardcover.',
	'Unread is temporarily living up to its name.',
	'Due to popular demand, we are unable to meet popular demand.',
	'So many books. So little bandwidth.',
	'Even the waitlist has a waitlist.',
	'Somewhere, a progress bar is lying to both of us.',
	'It’s not you. It’s all of you, at once.',
	'The refresh button appreciates your optimism.',
	'Emergency recommendation protocol: judge it by the cover.',
	'For once, ‘I couldn’t get into it’ is a technical issue.',
	'The algorithm is offline. That book on your nightstand sees its chance.',
	'You’re reading our most popular page today. Sorry about that.',
	'Yes, refreshing this page counts as a reread.',
	'The server is down. The book club suspects the husband.',
	'If anyone asks, you stopped reading for technical reasons.'
] as const;

export function unavailableQuote(seed: number, pathname: string): string {
	return errorQuote(UNAVAILABLE_QUOTES, seed, pathname);
}
