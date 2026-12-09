<script lang="ts">
	import { t } from '$lib/copy';

	let { email }: { email: string } = $props();
	const [beforeEmail, afterEmail] = t('shared.emailConfirmation.inbox').split('{{email}}');
</script>

<p class="typ-body">{beforeEmail}<strong>{email}</strong>{afterEmail}</p>

<style>
	p {
		margin: 0;
		overflow-wrap: anywhere;
	}
</style>
