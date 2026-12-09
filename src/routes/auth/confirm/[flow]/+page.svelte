<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import type { PageProps } from './$types';
	import Button from '$lib/components/Button.svelte';
	import EmailConfirmationMessage from '$lib/components/EmailConfirmationMessage.svelte';
	import ResendEmailButton from '$lib/components/ResendEmailButton.svelte';
	import { completeAuthSuccess } from '$lib/auth/completeAuthSuccess';
	import {
		getGuestPasswordSetupUser,
		isVerifiedEmailUser,
		resendEmailConfirmation,
		setGuestPasswordSetupUser
	} from '$lib/auth/emailConfirmation';
	import { emailResendDeadline } from '$lib/auth/emailResendCooldown';
	import { MIN_NEW_PASSWORD_LENGTH } from '$lib/auth/passwordPolicy';
	import { getEmailConfirmationSession, getSupabase } from '$lib/supabase';
	import { t } from '$lib/copy';
	import { authModalRequestStore } from '$lib/stores/authModalRequest';

	let { data }: PageProps = $props();
	let screen = $state<'loading' | 'invalid' | 'request' | 'inbox' | 'password' | 'recovery'>(
		'loading'
	);
	let email = $state('');
	let password = $state('');
	let confirmation = $state('');
	let recoveryEmail = $state('');
	let setupUserId: string | null = null;
	let guestCanResend = $state(false);
	let busy = $state(false);
	let error = $state('');
	let message = $state('');
	let emailInput = $state<HTMLInputElement>();
	let passwordInput = $state<HTMLInputElement>();

	onMount(() => {
		let active = true;
		async function openConfirmation() {
			const flow = data.flow;
			const client = getSupabase();
			if (!client) {
				screen = 'invalid';
				return;
			}

			try {
				const session = await getEmailConfirmationSession(flow);
				if (!active) return;
				if (session && flow === 'signup') {
					await goto(resolve('/rate'), { replaceState: true });
					return;
				}
				if (session) {
					setupUserId = session.user.id;
					setGuestPasswordSetupUser(setupUserId);
					await openPasswordForm();
					return;
				}
				if (flow === 'guest') {
					const {
						data: { user }
					} = await client.auth.getUser();
					if (!active) return;
					const savedUserId = getGuestPasswordSetupUser();
					if (savedUserId && user?.id === savedUserId && isVerifiedEmailUser(user)) {
						setupUserId = savedUserId;
						await openPasswordForm();
						return;
					}
					guestCanResend = user?.is_anonymous === true;
					email = guestCanResend ? (user?.new_email ?? '') : '';
				}
			} catch {
				// An unusable callback uses the same recovery path as an expired link.
			}
			if (active) screen = 'invalid';
		}
		void openConfirmation();
		return () => {
			active = false;
		};
	});

	async function openRequest() {
		error = '';
		message = '';
		screen = 'request';
		await tick();
		emailInput?.focus();
	}

	async function resend(e?: SubmitEvent) {
		e?.preventDefault();
		if (busy || emailResendDeadline(data.flow, email) > Date.now()) return;
		error = '';
		message = '';
		busy = true;
		try {
			const client = getSupabase();
			const address = email.trim();
			const result = client ? await resendEmailConfirmation(client, data.flow, address) : 'failed';
			if (result === 'sent') {
				email = address;
				if (screen === 'inbox') message = t('shared.emailConfirmation.resent');
				screen = 'inbox';
			} else if (result === 'missing-guest') {
				guestCanResend = false;
				screen = 'request';
			} else {
				error = t('shared.emailConfirmation.resendFailed');
			}
		} finally {
			busy = false;
		}
	}

	async function openPasswordForm() {
		screen = 'password';
		await tick();
		passwordInput?.focus();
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
			if (userError || !setupUserId || user?.id !== setupUserId || !isVerifiedEmailUser(user)) {
				setGuestPasswordSetupUser(null);
				password = '';
				confirmation = '';
				screen = 'invalid';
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

<div class="confirmation">
	<section class="confirmation__panel" aria-labelledby="confirmation-title">
		<h1 id="confirmation-title" class="typ-h3">
			{t(
				screen === 'inbox'
					? 'shared.emailConfirmation.title'
					: screen === 'password'
						? 'shared.emailConfirmation.choosePassword'
						: screen === 'recovery'
							? 'shared.authModal.resetPasswordTitle'
							: 'shared.authModal.createAccount'
			)}
		</h1>
		{#if error}<p class="confirmation__error" role="alert">{error}</p>{/if}
		{#if message}<p role="status">{message}</p>{/if}
		{#if screen === 'loading'}
			<p role="status">{t('shared.resetPasswordPage.loading')}</p>
		{:else if screen === 'invalid'}
			<p>{t('shared.emailConfirmation.invalidOrExpired')}</p>
			<Button variant="primary" pill onclick={openRequest}>
				{t('shared.emailConfirmation.getNewLink')}
			</Button>
		{:else if screen === 'request'}
			{#if data.flow === 'guest' && !guestCanResend}
				<p>{t('shared.emailConfirmation.originalBrowser')}</p>
				<Button variant="secondary" pill href={resolve('/')}>
					{t('shared.resetPasswordPage.backHome')}
				</Button>
			{:else}
				<p>{t('shared.emailConfirmation.requestLead')}</p>
				<form onsubmit={resend}>
					<label for="confirmation-email">{t('shared.authModal.email')}</label>
					<input
						id="confirmation-email"
						type="email"
						autocomplete="email"
						required
						bind:this={emailInput}
						bind:value={email}
						disabled={busy}
					/>
					<ResendEmailButton
						type="submit"
						flow={data.flow}
						{email}
						{busy}
						label={t('shared.emailConfirmation.getNewLink')}
					/>
				</form>
			{/if}
		{:else if screen === 'inbox'}
			<EmailConfirmationMessage {email} />
			<ResendEmailButton flow={data.flow} {email} {busy} onclick={() => void resend()} />
			<Button
				variant="secondary"
				pill
				onclick={() => authModalRequestStore.open('signup')}
				disabled={busy}
			>
				{t('shared.emailConfirmation.changeEmail')}
			</Button>
		{:else if screen === 'recovery'}
			<p>{recoveryEmail}</p>
			<Button variant="primary" pill disabled={busy} onclick={sendPasswordResetLink}>
				{t(busy ? 'shared.authModal.sendingResetLink' : 'shared.authModal.sendResetLink')}
			</Button>
		{:else if screen === 'password'}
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
	.confirmation {
		display: grid;
		justify-items: center;
		align-items: start;
		min-height: 50vh;
		padding: var(--space-8) var(--space-4);
	}
	.confirmation__panel {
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
	.confirmation__error {
		color: var(--color-error-text);
	}
</style>
