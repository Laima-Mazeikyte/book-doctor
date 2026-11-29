import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Book } from '$lib/types/book';
import BookSummarySheet from './BookSummarySheet.svelte';
import type { BookSummarySheetState } from './bookSummarySheet';
import { authStore } from '$lib/stores/auth';
import type { Session } from '@supabase/supabase-js';

const book: Book = {
	id: 'uuid-book-1',
	book_id: '01KR2ADTNG29NSQV23VAGV8FXB',
	slug: 'a-book-an-author',
	title: 'A book',
	author: 'An author',
	summary: 'A complete summary'
};

function trigger(): HTMLButtonElement {
	const button = document.createElement('button');
	button.type = 'button';
	button.textContent = 'Open book';
	document.body.append(button);
	return button;
}

it('renders the tagged loading state without fabricating a partial Book', async () => {
	const triggerElement = trigger();
	const state: BookSummarySheetState = {
		kind: 'loading',
		identity: { bookUlid: book.book_id, title: book.title },
		trigger: triggerElement
	};
	const rendered = render(BookSummarySheet, { state, onClose: vi.fn() });

	await expect.element(rendered.getByRole('status')).toBeVisible();
	await expect.element(rendered.getByRole('heading', { name: 'A book' })).toBeVisible();
});

it('renders stable unavailable copy and exposes a translated retry action', async () => {
	const triggerElement = trigger();
	const onRetry = vi.fn();
	const state: BookSummarySheetState = {
		kind: 'error',
		identity: { bookUlid: book.book_id, title: book.title },
		message: 'Book details unavailable. Please try again.',
		trigger: triggerElement
	};
	const rendered = render(BookSummarySheet, { state, onClose: vi.fn(), onRetry });

	const alert = rendered.getByRole('alert');
	await expect.element(alert).toHaveTextContent('Book details unavailable. Please try again.');
	await expect.element(alert).not.toHaveTextContent('PostgREST: permission denied');
	await rendered.getByRole('button', { name: 'Retry', exact: true }).click();
	expect(onRetry).toHaveBeenCalledTimes(1);
});

it('restores focus to the exact activation control after close', async () => {
	const triggerElement = trigger();
	triggerElement.focus();
	let state: BookSummarySheetState = { kind: 'ready', book, trigger: triggerElement };
	const renderedRef: { current?: ReturnType<typeof render> } = {};
	const onClose = vi.fn(() => {
		state = { kind: 'closed' };
		void renderedRef.current?.rerender({ state });
	});
	const rendered = render(BookSummarySheet, { state, onClose });
	renderedRef.current = rendered;

	await rendered.getByRole('button', { name: 'Close summary' }).click();
	await expect.poll(() => document.activeElement === triggerElement).toBe(true);
	expect(onClose).toHaveBeenCalledTimes(1);
});

it('renders HTML-like book fields as text rather than executable markup', async () => {
	const title = '<img src=x onerror=alert(1)>';
	const summary = '<script>alert(2)</script>';
	const state: BookSummarySheetState = {
		kind: 'ready',
		book: { ...book, title, summary },
		trigger: trigger()
	};
	const rendered = render(BookSummarySheet, { state, onClose: vi.fn() });
	await expect.element(rendered.getByRole('heading', { name: title, exact: true })).toBeVisible();
	await expect.element(rendered.getByText(summary, { exact: true })).toBeVisible();
	expect(document.querySelector('img[src="x"]')).toBeNull();
});

it('omits awards from the summary sheet even when the book has award data', async () => {
	const rendered = render(BookSummarySheet, {
		state: {
			kind: 'ready',
			book: {
				...book,
				awards: [{ rank: 42, name: 'Example Award', status: 'nominee', year: 2019 }]
			},
			trigger: trigger()
		},
		onClose: vi.fn()
	});
	await expect.element(rendered.getByText('A complete summary', { exact: true })).toBeVisible();
	await expect
		.element(rendered.getByRole('heading', { name: 'Awards', exact: true }))
		.not.toBeInTheDocument();
});

it('links the title directly to the full page and leaves corrections on that page', async () => {
	authStore.setSession({
		access_token: 'token',
		user: { id: 'reader', is_anonymous: false }
	} as Session);
	const rendered = render(BookSummarySheet, {
		state: { kind: 'ready', book, trigger: trigger() },
		onClose: vi.fn()
	});
	await expect
		.element(rendered.getByRole('link', { name: book.title, exact: true }))
		.toHaveAttribute('href', `/books/${book.slug}`);
	await expect
		.element(rendered.getByRole('link', { name: 'View book page →', exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(rendered.getByRole('button', { name: 'Suggest a correction', exact: true }))
		.not.toBeInTheDocument();
	rendered.unmount();
	authStore.setSession(null);
});
