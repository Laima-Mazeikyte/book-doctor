<script lang="ts">
	import Button from './Button.svelte';
	import { emailResendDeadline } from '$lib/auth/emailResendCooldown';
	import type { EmailConfirmationFlow } from '$lib/auth/emailConfirmation';
	import { t } from '$lib/copy';

	let {
		flow,
		email,
		busy,
		sending,
		onclick
	}: {
		flow: EmailConfirmationFlow;
		email: string;
		busy: boolean;
		sending: boolean;
		onclick: () => void;
	} = $props();

	const timerId = $props.id();
	let secondsLeft = $state(0);
	const countdown = $derived(
		`${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`
	);
	const buttonLabel = $derived(
		t(sending ? 'shared.authModal.sendingResetLink' : 'shared.emailConfirmation.resend')
	);

	$effect(() => {
		const deadline = emailResendDeadline(flow, email);
		let timer: number | undefined;
		function update() {
			secondsLeft = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
			if (secondsLeft === 0) window.clearInterval(timer);
		}
		update();
		if (deadline <= Date.now()) return;
		timer = window.setInterval(update, 1000);
		return () => window.clearInterval(timer);
	});
</script>

<Button
	variant="secondary"
	pill
	disabled={busy || secondsLeft > 0}
	aria-label={buttonLabel}
	aria-describedby={secondsLeft ? timerId : undefined}
	{onclick}
>
	{buttonLabel}
	{#if secondsLeft > 0}
		<span class="countdown" id={timerId} role="timer">{countdown}</span>
	{/if}
</Button>

<style>
	.countdown {
		margin-inline-start: var(--space-2);
		font-variant-numeric: tabular-nums;
	}
</style>
