import type { SupabaseClient, User } from '@supabase/supabase-js';
import { writable } from 'svelte/store';
import { startEmailResendCooldown } from './emailResendCooldown';
import { runAuthMutation } from './mutations';
import { withTimeout } from '$lib/requests/timeout';

export type EmailConfirmationFlow = 'signup' | 'guest';
const guestSetupKey = 'unread:guest-password-setup';
export const guestPasswordSetupUser = writable<string | null>(null);

export function isVerifiedEmailUser(
	user: User | null | undefined
): user is User & { email: string; email_confirmed_at: string } {
	return !!user?.email && !!user.email_confirmed_at && user.is_anonymous !== true;
}

export function setGuestPasswordSetupUser(userId: string | null): void {
	guestPasswordSetupUser.set(userId);
	try {
		if (userId) sessionStorage.setItem(guestSetupKey, userId);
		else sessionStorage.removeItem(guestSetupKey);
	} catch {
		// Setup can still finish in this tab when storage is unavailable.
	}
}

export function restoreGuestPasswordSetupUser(): void {
	try {
		guestPasswordSetupUser.set(sessionStorage.getItem(guestSetupKey));
	} catch {
		// The in-memory setup state is available when storage is disabled.
	}
}

export function isEmailConfirmationCode(code: string): boolean {
	return /^[0-9]{6}$/.test(code);
}

async function hasPendingGuestEmail(client: SupabaseClient, guestId: string, email: string) {
	const {
		data: { user },
		error
	} = await withTimeout(() => client.auth.getUser());
	return (
		!error &&
		user?.id === guestId &&
		user.is_anonymous === true &&
		user.new_email?.toLowerCase() === email.toLowerCase()
	);
}

export async function verifyEmailConfirmation(
	client: SupabaseClient,
	email: string,
	token: string,
	expectedGuestId: string | null
): Promise<'verified' | 'invalid' | 'failed'> {
	if (!isEmailConfirmationCode(token)) return 'invalid';
	try {
		if (expectedGuestId && !(await hasPendingGuestEmail(client, expectedGuestId, email)))
			return 'failed';

		const { data, error } = await runAuthMutation(client, () =>
			client.auth.verifyOtp({
				email,
				token,
				type: expectedGuestId ? 'email_change' : 'email'
			})
		);
		if (error) return error.code === 'otp_expired' ? 'invalid' : 'failed';

		const user = data.session?.user;
		if (!isVerifiedEmailUser(user) || user.email.toLowerCase() !== email.toLowerCase())
			return 'failed';
		if (expectedGuestId && user.id !== expectedGuestId) return 'failed';
		return 'verified';
	} catch {
		return 'failed';
	}
}

export async function resendEmailConfirmation(
	client: SupabaseClient,
	email: string,
	expectedGuestId: string | null
): Promise<boolean> {
	try {
		if (!expectedGuestId) {
			const { error } = await runAuthMutation(client, () =>
				client.auth.resend({ type: 'signup', email })
			);
			startEmailResendCooldown('signup', email, error);
			return !error;
		}

		// An anonymous user has only a pending email. Auth's resend endpoint looks up
		// the current email, so reissue the change from the original guest session.
		if (!(await hasPendingGuestEmail(client, expectedGuestId, email))) return false;

		const { error } = await runAuthMutation(client, () => client.auth.updateUser({ email }));
		startEmailResendCooldown('guest', email, error);
		return !error;
	} catch {
		return false;
	}
}
