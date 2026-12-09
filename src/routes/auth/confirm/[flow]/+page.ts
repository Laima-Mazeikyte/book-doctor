import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import type { EmailConfirmationFlow } from '$lib/auth/emailConfirmation';

export const load: PageLoad = ({ params }): { flow: EmailConfirmationFlow } => {
	if (params.flow !== 'signup' && params.flow !== 'guest') error(404);
	return { flow: params.flow };
};
