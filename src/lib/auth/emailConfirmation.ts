import { base } from '$app/paths';
import { isAuthSessionMissingError, type SupabaseClient, type User } from '@supabase/supabase-js';
import { startEmailResendCooldown } from './emailResendCooldown';

export type EmailConfirmationFlow = 'signup' | 'guest';
const guestSetupKey = 'unread:guest-password-setup';
let guestSetupUserId: string | null = null;

export function emailConfirmationPath(flow: EmailConfirmationFlow): string {
	return `${base}/auth/confirm/${flow}`;
}

export function emailConfirmationRedirect(flow: EmailConfirmationFlow): string {
	return new URL(emailConfirmationPath(flow), window.location.origin).href;
}

export function isVerifiedEmailUser(
	user: User | null | undefined
): user is User & { email: string; email_confirmed_at: string } {
	return !!user?.email && !!user.email_confirmed_at && user.is_anonymous !== true;
}

export function setGuestPasswordSetupUser(userId: string | null): void {
	guestSetupUserId = userId;
	try {
		if (userId) sessionStorage.setItem(guestSetupKey, userId);
		else sessionStorage.removeItem(guestSetupKey);
	} catch {
		// Setup can still finish in this tab when storage is unavailable.
	}
}

export function getGuestPasswordSetupUser(): string | null {
	try {
		return guestSetupUserId ?? sessionStorage.getItem(guestSetupKey);
	} catch {
		return guestSetupUserId;
	}
}

export async function resendEmailConfirmation(
	client: SupabaseClient,
	flow: EmailConfirmationFlow,
	email: string,
	expectedGuestId?: string
): Promise<'sent' | 'failed' | 'missing-guest'> {
	const options = { emailRedirectTo: emailConfirmationRedirect(flow) };
	try {
		if (flow === 'signup') {
			const { error } = await client.auth.resend({ type: 'signup', email, options });
			startEmailResendCooldown(flow, email, error);
			return error ? 'failed' : 'sent';
		}

		// An anonymous user has only a pending email. Auth's resend endpoint looks up
		// the current email, so reissue the change from the original guest session.
		const {
			data: { user },
			error: userError
		} = await client.auth.getUser();
		if (userError && !isAuthSessionMissingError(userError)) return 'failed';
		if (!user?.is_anonymous || (expectedGuestId && user.id !== expectedGuestId)) {
			return 'missing-guest';
		}
		if (user.new_email?.toLowerCase() !== email.toLowerCase()) return 'failed';

		const { error } = await client.auth.updateUser({ email }, options);
		startEmailResendCooldown(flow, email, error);
		return error ? 'failed' : 'sent';
	} catch {
		return 'failed';
	}
}
