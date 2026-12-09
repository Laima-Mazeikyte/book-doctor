import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { loadEnv } from 'vite';

const origin = 'http://localhost:4173';
const env = loadEnv('production', process.cwd(), '');
const supabaseUrl = new URL(env.PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL).origin;
const authStorageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
const email = 'reader@example.test';
const password = 'test-password';
const guestId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const readerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ratedBook = {
	id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
	book_id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
	book_name: 'The Guest Shelf',
	author: 'A. Reader'
};

function user(id: string, anonymous = false) {
	return {
		id,
		email: anonymous ? undefined : email,
		email_confirmed_at: anonymous ? undefined : '2026-12-08T12:00:00Z',
		is_anonymous: anonymous,
		aud: 'authenticated',
		role: 'authenticated',
		app_metadata: { provider: anonymous ? 'anonymous' : 'email' },
		user_metadata: {},
		created_at: '2026-12-08T12:00:00Z'
	};
}

function session(account: ReturnType<typeof user>) {
	const expiresAt = Math.floor(Date.now() / 1000) + 3600;
	const encode = (part: unknown) => Buffer.from(JSON.stringify(part)).toString('base64url');
	const accessToken = [
		encode({ alg: 'HS256', typ: 'JWT' }),
		encode({ sub: account.id, exp: expiresAt, is_anonymous: account.is_anonymous }),
		'test'
	].join('.');
	return {
		access_token: accessToken,
		refresh_token: `refresh-${account.id}`,
		token_type: 'bearer',
		expires_in: 3600,
		expires_at: expiresAt,
		user: account
	};
}

function confirmationLink(redirect: string, account: ReturnType<typeof user>, type: string) {
	const tokens = session(account);
	const hash = new URLSearchParams({
		access_token: tokens.access_token,
		refresh_token: tokens.refresh_token,
		token_type: tokens.token_type,
		expires_in: String(tokens.expires_in),
		expires_at: String(tokens.expires_at),
		type
	});
	return `${redirect}#${hash}`;
}

async function seedSession(page: Page, account: ReturnType<typeof user>) {
	await page.addInitScript(
		({ key, session }) => {
			if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(session));
		},
		{ key: authStorageKey, session: session(account) }
	);
}

function authFixture() {
	const state = {
		signupRedirect: '',
		guestRedirect: '',
		pendingGuestEmail: '',
		resendCount: 0,
		failResend: false,
		readerConfirmed: false,
		requireRecentLogin: false,
		recoveryRedirect: '',
		passwordUpdates: [] as { id: string; password: string }[]
	};

	async function install(context: BrowserContext) {
		await context.route(`${supabaseUrl}/**`, async (route) => {
			const request = route.request();
			const url = new URL(request.url());
			const authHeader = request.headers().authorization ?? '';
			const claims = authHeader.split('.')[1];
			const identity = claims ? JSON.parse(Buffer.from(claims, 'base64url').toString()) : null;
			const account = user(identity?.sub ?? readerId, identity?.is_anonymous === true);
			const redirect = url.searchParams.get('redirect_to') ?? '';

			if (url.pathname === '/auth/v1/signup') {
				state.signupRedirect = redirect;
				return route.fulfill({
					json: {
						user: {
							...user(readerId),
							email_confirmed_at: null,
							email: request.postDataJSON().email
						}
					}
				});
			}
			if (url.pathname === '/auth/v1/resend') {
				state.resendCount++;
				expect(request.postDataJSON()).toMatchObject({ type: 'signup', email });
				return state.failResend
					? route.fulfill({
							status: 429,
							json: {
								error_code: 'over_email_send_rate_limit',
								msg: 'For security purposes, you can only request this after 17 seconds.'
							}
						})
					: route.fulfill({ json: {} });
			}
			if (url.pathname === '/auth/v1/recover') {
				expect(request.postDataJSON()).toMatchObject({ email });
				state.recoveryRedirect = redirect;
				return route.fulfill({ json: {} });
			}
			if (url.pathname === '/auth/v1/token') {
				if (url.searchParams.get('grant_type') === 'password') {
					const update = state.passwordUpdates.find(
						(entry) => entry.password === request.postDataJSON().password
					);
					if (update) return route.fulfill({ json: session(user(update.id)) });
					if (!state.readerConfirmed) {
						return route.fulfill({
							status: 400,
							json: { error_code: 'email_not_confirmed', msg: 'Email not confirmed' }
						});
					}
				}
				const refreshToken = request.postDataJSON()?.refresh_token;
				const id = refreshToken === `refresh-${guestId}` ? guestId : account.id;
				return route.fulfill({ json: session(user(id)) });
			}
			if (url.pathname === '/auth/v1/user') {
				if (request.method() === 'PUT') {
					const body = request.postDataJSON();
					if (account.is_anonymous) {
						expect(body).toMatchObject({ email });
						expect(body).not.toHaveProperty('password');
						expect(account.id).toBe(guestId);
						state.guestRedirect = redirect;
						state.pendingGuestEmail = body.email;
					} else {
						if (state.requireRecentLogin) {
							return route.fulfill({
								status: 400,
								json: {
									error_code: 'reauthentication_needed',
									msg: 'Password update requires reauthentication'
								}
							});
						}
						state.passwordUpdates.push({ id: account.id, password: body.password });
					}
				}
				return route.fulfill({
					json: {
						...account,
						new_email: account.is_anonymous ? state.pendingGuestEmail : undefined
					}
				});
			}
			if (
				url.pathname === '/rest/v1/user_ratings' &&
				account.id === guestId &&
				url.searchParams.get('user_id') === `eq.${guestId}`
			) {
				return route.fulfill({
					json: [{ book_id: ratedBook.book_id, book_rating: 5, books: ratedBook }],
					headers: { 'content-range': '0-0/1' }
				});
			}
			return route.fulfill({ json: [], headers: { 'content-range': '*/0' } });
		});
		await context.route('**/api/**', (route) =>
			route.fulfill({
				json: { books: [], count: 0, status: 'completed' }
			})
		);
	}

	return { state, install };
}

test('new signup and unconfirmed sign-in show the inbox screen with resend and address editing', async ({
	page
}) => {
	await page.clock.install();
	const fixture = authFixture();
	await fixture.install(page.context());
	await page.goto(origin);
	await page.getByRole('button', { name: 'Join Unread', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Email', { exact: true }).fill(email);
	const signupPassword = dialog.getByLabel('Password', { exact: true });
	await expect(signupPassword).toHaveAttribute('minlength', '8');
	await signupPassword.fill('sevenxx');
	await dialog.locator('form').getByRole('button', { name: 'Join Unread', exact: true }).click();
	await expect(dialog.getByText('At least 8 characters.', { exact: true })).toBeVisible();
	expect(fixture.state.signupRedirect).toBe('');
	await signupPassword.fill(password);
	await dialog.locator('form').getByRole('button', { name: 'Join Unread', exact: true }).click();

	const heading = dialog.getByRole('heading', { name: 'Check your email' });
	await expect(heading).toBeFocused();
	await expect(
		dialog.getByText(`Look for a confirmation link at ${email}.`, { exact: true })
	).toBeVisible();
	expect(fixture.state.signupRedirect).toBe(`${origin}/auth/confirm/signup`);
	await expect(dialog.getByLabel('Password', { exact: true })).toHaveCount(0);
	const resend = dialog.getByRole('button', { name: 'Resend email', exact: true });
	const timer = dialog.getByRole('timer');
	await expect(resend).toBeDisabled();
	await expect(timer).toHaveText(/^(1:00|0:59)$/);
	expect(fixture.state.resendCount).toBe(0);

	await page.clock.fastForward(61_000);
	await expect(resend).toBeEnabled();
	fixture.state.failResend = true;
	await resend.click();
	await expect(dialog.getByRole('alert')).toHaveText('We couldn’t resend the email. Try again.');
	await expect(resend).toBeDisabled();
	await expect(timer).toHaveText(/^0:1[67]$/);
	await page.clock.fastForward(18_000);
	await expect(resend).toBeEnabled();

	fixture.state.failResend = false;
	await resend.click();
	await expect(dialog.getByRole('status')).toHaveText(
		'Check your inbox for a new confirmation link.'
	);
	await expect(resend).toBeDisabled();
	expect(fixture.state.resendCount).toBe(2);

	await dialog.getByRole('button', { name: 'Use a different email' }).click();
	await expect(dialog.getByLabel('Email', { exact: true })).toHaveValue(email);
	await expect(dialog.getByLabel('Password', { exact: true })).toHaveValue('');
	await dialog.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(dialog).toBeHidden();
	await page.getByRole('banner').getByRole('button', { name: 'Log in', exact: true }).click();
	await dialog.getByLabel('Password', { exact: true }).fill(password);
	await dialog.locator('form').getByRole('button', { name: 'Log in', exact: true }).click();
	await expect(heading).toBeVisible();
	await expect(resend).toBeDisabled();

	fixture.state.readerConfirmed = true;
	await page.goto(confirmationLink(fixture.state.signupRedirect, user(readerId), 'signup'));
	await expect(page).toHaveURL(`${origin}/rate`);
	await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeVisible();
});

test('a guest can verify on another device and set a password for the same user', async ({
	page,
	browser
}) => {
	await page.clock.install();
	const fixture = authFixture();
	await fixture.install(page.context());
	await seedSession(page, user(guestId, true));
	await page.goto(`${origin}/my-bookshelf`);
	await expect(page.getByText(ratedBook.book_name, { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Join Unread', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Password', { exact: true })).toHaveCount(0);
	await dialog.getByLabel('Email', { exact: true }).fill(email);
	await dialog.getByRole('button', { name: 'Send confirmation email' }).click();
	await expect(dialog.getByRole('heading', { name: 'Check your email' })).toBeVisible();
	expect(fixture.state.guestRedirect).toBe(`${origin}/auth/confirm/guest`);
	const resend = dialog.getByRole('button', { name: 'Resend email' });
	await expect(resend).toBeDisabled();
	await expect(dialog.getByRole('timer')).toBeVisible();
	await page.clock.fastForward(61_000);
	await resend.click();
	await expect(dialog.getByRole('status')).toHaveText(
		'Check your inbox for a new confirmation link.'
	);
	expect(fixture.state.resendCount).toBe(0);
	expect(fixture.state.passwordUpdates).toEqual([]);

	const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
	try {
		await fixture.install(phone);
		const mobile = await phone.newPage();
		await mobile.goto(confirmationLink(fixture.state.guestRedirect, user(guestId), 'email_change'));
		await expect(mobile.getByRole('heading', { name: 'Choose a password' })).toBeVisible();
		await expect(mobile.getByLabel('Password', { exact: true })).toBeFocused();
		await mobile.reload();
		const guestPassword = mobile.getByLabel('Password', { exact: true });
		await expect(guestPassword).toBeFocused();
		await expect(guestPassword).toHaveAttribute('minlength', '8');
		await guestPassword.fill('sevenxx');
		await mobile.getByLabel('Confirm password', { exact: true }).fill('sevenxx');
		await mobile.getByRole('button', { name: 'Save password' }).click();
		expect(fixture.state.passwordUpdates).toEqual([]);
		await guestPassword.fill(password);
		await mobile.getByLabel('Confirm password', { exact: true }).fill(password);
		await mobile.getByRole('button', { name: 'Save password' }).click();
		await expect(mobile).toHaveURL(`${origin}/rate`);
		expect(fixture.state.passwordUpdates).toEqual([{ id: guestId, password }]);
	} finally {
		await phone.close();
	}

	const freshBrowser = await browser.newContext();
	try {
		await fixture.install(freshBrowser);
		const freshPage = await freshBrowser.newPage();
		await freshPage.goto(origin);
		await freshPage
			.getByRole('banner')
			.getByRole('button', { name: 'Log in', exact: true })
			.click();
		const signIn = freshPage.getByRole('dialog').locator('form');
		await signIn.getByLabel('Email', { exact: true }).fill(email);
		await signIn.getByLabel('Password', { exact: true }).fill(password);
		await signIn.getByRole('button', { name: 'Log in', exact: true }).click();
		await expect(freshPage.getByRole('button', { name: 'Account', exact: true })).toBeVisible();
		await freshPage.goto(`${origin}/my-bookshelf`);
		await expect(freshPage.getByText(ratedBook.book_name, { exact: true })).toBeVisible();
	} finally {
		await freshBrowser.close();
	}
});

test('a guest with a stale session finishes password setup through a recovery link', async ({
	page
}) => {
	const fixture = authFixture();
	fixture.state.requireRecentLogin = true;
	await fixture.install(page.context());
	await page.goto(confirmationLink(`${origin}/auth/confirm/guest`, user(guestId), 'email_change'));
	await page.getByLabel('Password', { exact: true }).fill(password);
	await page.getByLabel('Confirm password', { exact: true }).fill(password);
	await page.getByRole('button', { name: 'Save password' }).click();
	await expect(page.getByRole('heading', { name: 'Reset password' })).toBeVisible();
	expect(fixture.state.recoveryRedirect).toBe('');
	expect(fixture.state.passwordUpdates).toEqual([]);

	await page.getByRole('button', { name: 'Send reset link' }).click();
	await expect(page.getByRole('status')).toHaveText(
		'If an account exists for that email, you’ll get reset instructions shortly.'
	);
	expect(fixture.state.recoveryRedirect).toBe(`${origin}/auth/reset-password`);

	fixture.state.requireRecentLogin = false;
	await page.goto(confirmationLink(fixture.state.recoveryRedirect, user(guestId), 'recovery'));
	const newPassword = page.getByLabel('New password', { exact: true });
	await expect(newPassword).toHaveAttribute('minlength', '8');
	await expect(page.getByText('At least 8 characters.', { exact: true })).toBeVisible();
	await newPassword.fill(password);
	await page.getByLabel('Confirm password', { exact: true }).fill(password);
	await page.getByRole('button', { name: 'Update password' }).click();
	await expect(page).toHaveURL(`${origin}/rate`);
	expect(fixture.state.passwordUpdates).toEqual([{ id: guestId, password }]);
});

test('expired links offer a fresh signup link and direct a guest without its session to the original browser', async ({
	page
}) => {
	const fixture = authFixture();
	await fixture.install(page.context());
	await page.goto(`${origin}/auth/confirm/signup#error_code=otp_expired`);
	await expect(page.getByText('This confirmation link is invalid or has expired.')).toBeVisible();
	await page.getByRole('button', { name: 'Get a new link' }).click();
	await page.getByLabel('Email', { exact: true }).fill(email);
	await page.getByRole('button', { name: 'Get a new link' }).click();
	await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Resend email' })).toBeDisabled();
	await expect(page.getByRole('timer')).toBeVisible();

	await page.goto(`${origin}/auth/confirm/guest#error_code=otp_expired`);
	await page.getByRole('button', { name: 'Get a new link' }).click();
	await expect(
		page.getByText('Open Unread in the browser where you started, then request a new link.')
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Save password' })).toHaveCount(0);
	expect(fixture.state.passwordUpdates).toEqual([]);
});

test('opening the guest return page while signed into another account cannot start password setup', async ({
	page
}) => {
	const fixture = authFixture();
	await fixture.install(page.context());
	await seedSession(page, user(readerId));
	await page.goto(`${origin}/auth/confirm/guest`);
	await expect(page.getByText('This confirmation link is invalid or has expired.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Save password' })).toHaveCount(0);
	expect(fixture.state.passwordUpdates).toEqual([]);
});
