<script lang="ts">
	import LandingHero from './LandingHero.svelte';
	import Button from './Button.svelte';
	import ErrorQuote from './ErrorQuote.svelte';
	import { t } from '$lib/copy';

	let { status, quote }: { status: number; quote?: string } = $props();
	const eyebrow = $derived(
		status === 404
			? t('errors.notFoundLabel')
			: status === 503
				? t('errors.serviceUnavailableLabel')
				: t('errors.status', { status })
	);
</script>

<svelte:head>
	<title>{status} — {t('shared.header.siteName')}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet quoteTitle()}
	{#if quote}<ErrorQuote {quote} />{/if}
{/snippet}

<LandingHero
	title={quote ?? t('errors.unavailableTitle')}
	titleContent={quote ? quoteTitle : undefined}
	wide={!!quote}
	{eyebrow}
>
	<Button href="/" variant="primary" pill>{t('errors.backHome')}</Button>
</LandingHero>
