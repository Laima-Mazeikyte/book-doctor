import type { AuthError } from '@supabase/supabase-js';
import { SvelteMap } from 'svelte/reactivity';
import type { EmailConfirmationFlow } from './emailConfirmation';

const DEFAULT_RESEND_SECONDS = 60;
const deadlines = new SvelteMap<string, number>();

export function emailResendDeadline(flow: EmailConfirmationFlow, email: string): number {
	return deadlines.get(`${flow}:${email.trim().toLowerCase()}`) ?? 0;
}

export function startEmailResendCooldown(
	flow: EmailConfirmationFlow,
	email: string,
	error?: AuthError | null
): void {
	if (error && error.code !== 'over_email_send_rate_limit') return;
	const retryAfter = error?.message.match(/\bafter (\d+) seconds?\b/i)?.[1];
	const seconds = retryAfter === undefined ? DEFAULT_RESEND_SECONDS : Number(retryAfter);
	const now = Date.now();
	for (const [key, deadline] of deadlines) {
		if (deadline <= now) deadlines.delete(key);
	}
	deadlines.set(`${flow}:${email.trim().toLowerCase()}`, now + seconds * 1000);
}
