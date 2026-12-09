<script lang="ts">
	import { page } from '$app/state';
	import ErrorLanding from '$lib/components/ErrorLanding.svelte';
	import { notFoundQuote } from '$lib/copy/notFoundQuotes';
	import { unavailableQuote } from '$lib/copy/unavailableQuotes';

	const seed = $derived(page.data.errorQuoteSeed ?? 0);
	const quote = $derived(
		page.status === 404
			? notFoundQuote(seed, page.url.pathname)
			: page.status === 503
				? unavailableQuote(seed, page.url.pathname)
				: undefined
	);
</script>

<ErrorLanding status={page.status} {quote} />
