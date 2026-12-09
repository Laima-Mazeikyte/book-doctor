<script lang="ts">
	import { isEmailConfirmationCode } from '$lib/auth/emailConfirmation';
	import { t } from '$lib/copy';
	import Button from './Button.svelte';

	let {
		email,
		code = $bindable(),
		busy,
		invalid,
		onverify
	}: {
		email: string;
		code: string;
		busy: boolean;
		invalid: boolean;
		onverify: (code: string) => Promise<void>;
	} = $props();

	const codeId = $props.id();
	const [beforeEmail, afterEmail] = t('shared.emailConfirmation.inbox').split('{{email}}');
</script>

<form
	onsubmit={(event) => {
		event.preventDefault();
		if (!busy && isEmailConfirmationCode(code)) void onverify(code);
	}}
>
	<p class="typ-body">{beforeEmail}<strong>{email}</strong>{afterEmail}</p>
	<div class="field">
		<label for={codeId}>{t('shared.emailConfirmation.codeLabel')}</label>
		<input
			id={codeId}
			type="text"
			inputmode="numeric"
			autocomplete="one-time-code"
			maxlength="6"
			aria-invalid={invalid || undefined}
			bind:value={code}
			disabled={busy}
		/>
	</div>
	<Button type="submit" pill disabled={busy || !isEmailConfirmationCode(code)}>
		{t('shared.emailConfirmation.verify')}
	</Button>
</form>

<style>
	form {
		display: grid;
		gap: var(--space-4);
	}
	p {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.field {
		display: grid;
		gap: var(--space-1);
	}
	input {
		width: 100%;
		min-height: var(--min-tap);
		padding: var(--space-3) var(--space-5);
		font: inherit;
		font-size: var(--primitive-type-size-16);
		color: var(--color-text);
		background: var(--color-card-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		box-shadow: var(--shadow-input);
	}
	input:focus {
		outline: none;
		border-color: var(--color-focus);
		box-shadow: var(--shadow-focus-input);
	}
</style>
