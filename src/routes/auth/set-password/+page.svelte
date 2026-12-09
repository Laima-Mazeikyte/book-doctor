<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import { completeAuthSuccess } from '$lib/auth/completeAuthSuccess';
	import {
		getGuestPasswordSetupUser,
		isVerifiedEmailUser,
		setGuestPasswordSetupUser
	} from '$lib/auth/emailConfirmation';
	import { MIN_NEW_PASSWORD_LENGTH } from '$lib/auth/passwordPolicy';
	import Button from '$lib/components/Button.svelte';
	import { t } from '$lib/copy';
	import { getSupabase } from '$lib/supabase';

	let screen = $state<'loading' | 'password' | 'recovery'>('loading');
	let password = $state('');
	let confirmation = $state('');
	let recoveryEmail = $state('');
	let busy = $state(false);
	let error = $state('');
	let message = $state('');
	let passwordInput = $state<HTMLInputElement>();

	onMount(() => {
		let active = true;

		async function openPasswordForm() {
			const client = getSupabase();
			const setupUserId = getGuestPasswordSetupUser();
			const result = client && setupUserId ? await client.auth.getUser().catch(() => null) : null;
			if (!active) return;
			const user = result?.data.user;
			if (result?.error || !isVerifiedEmailUser(user) || user.id !== setupUserId) {
				await exitSetup();
				return;
			}
			screen = 'password';
			await tick();
			passwordInput?.focus();
		}

		void openPasswordForm();
		return () => {
			active = false;
		};
	});

	async function exitSetup() {
		setGuestPasswordSetupUser(null);
		password = '';
		confirmation = '';
		screen = 'loading';
		await goto(resolve('/'), { replaceState: true });
	}

	async function savePassword(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		error = '';
		if (password !== confirmation) {
			error = t('shared.resetPasswordPage.errorMismatch');
			return;
		}
		if (password.length < MIN_NEW_PASSWORD_LENGTH) {
			error = t('shared.resetPasswordPage.errorWeak');
			return;
		}

		busy = true;
		try {
			const client = getSupabase();
			if (!client) throw new Error('Auth unavailable');
			const {
				data: { user },
				error: userError
			} = await client.auth.getUser();
			if (userError || !isVerifiedEmailUser(user) || user.id !== getGuestPasswordSetupUser()) {
				await exitSetup();
				return;
			}
			const { error: updateError } = await client.auth.updateUser({ password });
			if (updateError?.code === 'reauthentication_needed') {
				recoveryEmail = user.email;
				password = '';
				confirmation = '';
				error = t('shared.resetPasswordPage.errorUpdateFailed');
				screen = 'recovery';
				return;
			}
			if (updateError) throw updateError;
		} catch {
			error = t('shared.emailConfirmation.passwordFailed');
			return;
		} finally {
			busy = false;
		}

		setGuestPasswordSetupUser(null);
		password = '';
		confirmation = '';
		screen = 'loading';
		await completeAuthSuccess().catch(() => {});
		await goto(resolve('/rate'), { replaceState: true });
	}

	async function sendPasswordResetLink() {
		if (busy) return;
		error = '';
		message = '';
		busy = true;
		try {
			const client = getSupabase();
			if (!client) throw new Error('Auth unavailable');
			const redirectTo = new URL(resolve('/auth/reset-password'), window.location.origin).href;
			const { error: resetError } = await client.auth.resetPasswordForEmail(recoveryEmail, {
				redirectTo
			});
			if (resetError) throw resetError;
			setGuestPasswordSetupUser(null);
			message = t('shared.authModal.successResetEmailSent');
		} catch {
			error = t('shared.authModal.errorResetEmailFailed');
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>{t('shared.authModal.createAccount')} — {t('shared.header.siteName')}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="password-setup">
	<section class="password-setup__panel" aria-labelledby="password-setup-title">
		<h1 id="password-setup-title" class="typ-h3">
			{t(
				screen === 'recovery'
					? 'shared.authModal.resetPasswordTitle'
					: 'shared.emailConfirmation.choosePassword'
			)}
		</h1>
		{#if error}<p class="password-setup__error" role="alert">{error}</p>{/if}
		{#if message}<p role="status">{message}</p>{/if}
		{#if screen === 'loading'}
			<p role="status">{t('shared.resetPasswordPage.loading')}</p>
		{:else if screen === 'recovery'}
			<p>{recoveryEmail}</p>
			<Button variant="primary" pill disabled={busy} onclick={sendPasswordResetLink}>
				{t(busy ? 'shared.authModal.sendingResetLink' : 'shared.authModal.sendResetLink')}
			</Button>
		{:else}
			<form onsubmit={savePassword}>
				<label for="guest-password">{t('shared.authModal.password')}</label>
				<input
					id="guest-password"
					type="password"
					autocomplete="new-password"
					minlength={MIN_NEW_PASSWORD_LENGTH}
					required
					aria-describedby="guest-password-hint"
					bind:this={passwordInput}
					bind:value={password}
					disabled={busy}
				/>
				<p id="guest-password-hint" class="typ-caption">
					{t('shared.authModal.passwordRulesSignUp', { minimum: MIN_NEW_PASSWORD_LENGTH })}
				</p>
				<label for="guest-password-confirm">{t('shared.resetPasswordPage.confirmPassword')}</label>
				<input
					id="guest-password-confirm"
					type="password"
					autocomplete="new-password"
					minlength={MIN_NEW_PASSWORD_LENGTH}
					required
					bind:value={confirmation}
					disabled={busy}
				/>
				<Button type="submit" variant="primary" pill disabled={busy}>
					{t(
						busy ? 'shared.resetPasswordPage.submitting' : 'shared.emailConfirmation.savePassword'
					)}
				</Button>
			</form>
		{/if}
	</section>
</div>

<style>
	.password-setup {
		display: grid;
		justify-items: center;
		align-items: start;
		min-height: 50vh;
		padding: var(--space-8) var(--space-4);
	}
	.password-setup__panel {
		display: grid;
		gap: var(--space-4);
		width: 100%;
		max-width: 26rem;
		padding: var(--space-6) var(--space-8);
		box-sizing: border-box;
		background: var(--color-card-bg);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-card);
	}
	h1,
	p {
		margin: 0;
	}
	form {
		display: grid;
		gap: var(--space-3);
	}
	input {
		width: 100%;
		min-height: var(--min-tap);
		box-sizing: border-box;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}
	.password-setup__error {
		color: var(--color-error-text);
	}
</style>
