import { createClient } from '@supabase/supabase-js';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY } from '$env/static/public';
import {
	emailConfirmationPath,
	isVerifiedEmailUser,
	type EmailConfirmationFlow
} from '$lib/auth/emailConfirmation';

/**
 * Browser-only Supabase client for auth and client-side DB access (e.g. user_ratings).
 * Created lazily so the module is safe to load during SSR (no env access at top level).
 * Use getSupabase() from client code (e.g. in onMount); never call from server.
 * Reads PUBLIC_SUPABASE_* (SvelteKit) or VITE_SUPABASE_* (Vite) from env.
 */
let _client: SupabaseClient | null = null;
let emailCallback: { flow: EmailConfirmationFlow; accessToken: string } | null = null;

export async function getEmailConfirmationSession(
	flow: EmailConfirmationFlow
): Promise<Session | null> {
	const client = getSupabase();
	if (!client) return null;
	const { error } = await client.auth.initialize();
	const callback = emailCallback;
	emailCallback = null;
	if (error || callback?.flow !== flow) return null;

	const {
		data: { session }
	} = await client.auth.getSession();
	if (session?.access_token !== callback.accessToken || !isVerifiedEmailUser(session.user))
		return null;
	return session;
}

export function getSupabase(): SupabaseClient | null {
	if (typeof window === 'undefined') return null;
	if (_client) return _client;
	const url =
		(typeof PUBLIC_SUPABASE_URL === 'string' && PUBLIC_SUPABASE_URL) ||
		import.meta.env.VITE_SUPABASE_URL;
	const key =
		(typeof PUBLIC_SUPABASE_ANON_KEY === 'string' && PUBLIC_SUPABASE_ANON_KEY) ||
		import.meta.env.VITE_SUPABASE_ANON_KEY;
	if (!url || !key) {
		console.error(
			'[supabase] Missing Supabase URL or anon key. Set PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY (or VITE_*) in .env'
		);
		return null;
	}
	_client = createClient(url, key, {
		auth: {
			detectSessionInUrl(url, params) {
				const defaultDetection = !!(params.access_token || params.error_description);
				const pathname = url.pathname.replace(/\/$/, '');
				const flow =
					pathname === emailConfirmationPath('guest')
						? 'guest'
						: pathname === emailConfirmationPath('signup')
							? 'signup'
							: null;
				if (!flow) return defaultDetection;

				const accessToken = params.access_token;
				const validType =
					flow === 'guest'
						? params.type === 'email_change'
						: params.type === 'signup' || params.type === 'email';
				if (!validType || !accessToken || !params.refresh_token || params.error) return false;

				// The SDK validates and consumes the URL session. Remember which session
				// belongs to this link so a preexisting login can't complete the flow.
				emailCallback = { flow, accessToken };
				return true;
			}
		}
	});
	return _client;
}
