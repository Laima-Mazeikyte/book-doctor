<script lang="ts">
	import { page } from '$app/state';
	import type { Snippet } from 'svelte';
	import { t } from '$lib/copy';
	import { unavailableQuote } from '$lib/copy/unavailableQuotes';
	import ErrorQuote from './ErrorQuote.svelte';

	let { centered = false, children }: { centered?: boolean; children?: Snippet } = $props();
	const quote = $derived(unavailableQuote(page.data.errorQuoteSeed ?? 0, page.url.pathname));
</script>

<div class="unavailable" class:centered>
	<div role="alert">
		<p class="label typ-caption">{t('errors.serviceUnavailableLabel')}</p>
		<p class="quote"><ErrorQuote {quote} /></p>
	</div>
	{@render children?.()}
</div>

<style>
	.unavailable {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-4);
	}
	.centered {
		flex: 1;
		justify-content: center;
		align-items: center;
		padding: var(--space-8) var(--space-4);
		text-align: center;
	}
	p {
		margin: 0;
	}
	.label {
		color: var(--color-text-muted);
	}
	.quote {
		margin-block-start: var(--space-2);
		color: var(--color-accent-brand);
		font-weight: 650;
		text-wrap: balance;
	}
	.centered .quote {
		max-width: 24ch;
		font-size: clamp(2rem, 5vw, 3.75rem);
		line-height: 1.12;
	}
</style>
