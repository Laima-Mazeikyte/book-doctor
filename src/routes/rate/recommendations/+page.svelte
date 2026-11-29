<script lang="ts">
	import type { FlavorEvidenceForDisplay } from '$lib/recommendations/flavorGroups';
	import { withTimeout } from '$lib/requests/timeout';
	import LibraryLoadNotice from '$lib/components/LibraryLoadNotice.svelte';
	import RecommendationLoadNotice from '$lib/components/RecommendationLoadNotice.svelte';
	import {
		normalizeDimensionMatchSnapshots,
		type DimensionMatchSnapshotsByBookId
	} from '$lib/recommendations/dimensionMatches';
	import { browser } from '$app/environment';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { get } from 'svelte/store';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import BookCard from '$lib/components/BookCard.svelte';
	import BookCardGridSkeleton from '$lib/components/BookCardGridSkeleton.svelte';
	import RecommendationsEmpty from '$lib/components/RecommendationsEmpty.svelte';
	import { ChevronDown } from 'lucide-svelte';
	import { planToReadStore } from '$lib/stores/planToRead';
	import { notInterestedStore } from '$lib/stores/notInterested';
	import RecommendationsLoading from '$lib/components/RecommendationsLoading.svelte';
	import { authInitStore, authRestorePending, authStore } from '$lib/stores/auth';
	import { ratingsStore } from '$lib/stores/ratings';
	import {
		coverPriorityFor,
		estimateGridColumns,
		trackGridColumns
	} from '$lib/components/book-card/coverPriority';
	import {
		buildCleanLikedAuthorSet,
		filterAuthorRelationshipAuthors,
		type AuthorRelationshipAuthorsByBookId
	} from '$lib/recommendations/authorRelationships';
	import { filterRatedLikedBookPrecedents } from '$lib/recommendations/likedBookPrecedents';
	import { resolveRecommendationsAuthLoad } from '$lib/recommendations/recommendationsAuth';
	import {
		createEmptyRecommendationsUniquePayload,
		recommendationsPageStore,
		type RecommendationsUniquePayload
	} from '$lib/stores/recommendationsPage';
	import {
		isValidRecSortId,
		sortRecHistoryBooks,
		type RecSortId
	} from '$lib/recommendations/sortRecHistoryBooks';
	import { ratedSummarySheetKeepAlive } from '$lib/stores/ratedSummarySheetKeepAlive';
	import { t } from '$lib/copy';
	import type { Book } from '$lib/types/book';

	const LS_SORT_KEY = 'book-doctor:recommendations-sort';

	function readRecSortFromLs(): RecSortId {
		if (!browser) return 'newest';
		try {
			const s = localStorage.getItem(LS_SORT_KEY);
			if (isValidRecSortId(s)) return s;
		} catch {
			// ignore
		}
		return 'newest';
	}

	const initialAuthRestorePending = browser && get(authRestorePending);
	if (browser && !initialAuthRestorePending) {
		recommendationsPageStore.ensureUser(get(authStore).user?.id ?? null);
	}
	let activeUserId: string | null = null;
	const initialSnapshot = recommendationsPageStore.getSnapshot();
	const authUserId = $derived($authStore.user?.id ?? null);

	let uniquePayload = $state<RecommendationsUniquePayload>(initialSnapshot.unique);
	let uniqueBooksLoading = $state(initialAuthRestorePending || !initialSnapshot.uniqueLoaded);
	let error = $state<string | null>(null);
	let viewMode = $state<'loading' | 'history' | 'empty' | 'error'>(
		!initialAuthRestorePending && initialSnapshot.uniqueLoaded
			? initialSnapshot.unique.hasRuns
				? 'history'
				: 'empty'
			: 'loading'
	);
	let activeRouteLoadId = 0;
	let retryGeneration = $state(0);
	let gridColumns = $state(estimateGridColumns());
	let sortOrder = $state<RecSortId>(readRecSortFromLs());

	const ratedBooksStore = ratingsStore.ratedBooks;
	const cleanLikedAuthorNames = $derived(buildCleanLikedAuthorSet($ratedBooksStore));
	const authorRelationshipAuthorsForDisplay = $derived.by((): AuthorRelationshipAuthorsByBookId => {
		const filtered: AuthorRelationshipAuthorsByBookId = {};
		for (const [bookId, candidates] of Object.entries(
			uniquePayload.authorRelationshipAuthorsByBookId
		)) {
			filtered[bookId] = filterAuthorRelationshipAuthors(candidates, cleanLikedAuthorNames);
		}
		return filtered;
	});
	const likedBookPrecedentsForDisplay = $derived.by((): Record<string, Book[]> => {
		const filtered: Record<string, Book[]> = {};
		for (const [bookId, precedents] of Object.entries(uniquePayload.likedBookPrecedentsByBookId)) {
			filtered[bookId] = uniquePayload.selectionSeedBookIds?.includes(bookId)
				? precedents
				: filterRatedLikedBookPrecedents(precedents, $ratingsStore);
		}
		return filtered;
	});

	const recommendedRawList = $derived.by(() =>
		uniquePayload.books.filter(
			(book) => !$notInterestedStore.has(book.book_id) && !$ratingsStore.has(book.id)
		)
	);

	const recommendedTabBooks = $derived.by(() =>
		sortRecHistoryBooks(recommendedRawList, sortOrder, uniquePayload.lastRecommendedAt)
	);

	const sortOptionLabel = $derived.by((): string => {
		switch (sortOrder) {
			case 'newest':
				return t('recommendations.sort.newest');
			case 'oldest':
				return t('recommendations.sort.oldest');
			default: {
				const _x: never = sortOrder;
				return _x;
			}
		}
	});

	function setRecSortOrder(next: RecSortId) {
		sortOrder = next;
		try {
			localStorage.setItem(LS_SORT_KEY, next);
		} catch {
			// ignore
		}
	}

	const currentHistoryBooks = $derived.by((): Book[] => {
		const list = recommendedTabBooks;
		const keep = $ratedSummarySheetKeepAlive;
		if (keep && !list.some((b) => b.id === keep.bookId)) {
			return [...list, keep.book];
		}
		return list;
	});

	async function fetchUniqueBooks(accessToken: string): Promise<RecommendationsUniquePayload> {
		return withTimeout(async (signal) => {
			const res = await fetch('/api/recommendations/unique', {
				headers: { Authorization: `Bearer ${accessToken}` },
				signal
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const data: {
				books?: Book[];
				flavorEvidenceByBookId?: Record<string, FlavorEvidenceForDisplay>;
				flavorReferenceBooksById?: Record<string, Book>;
				hasRuns?: boolean;
				lastRecommendedAt?: Record<string, number>;
				likedBookPrecedentsByBookId?: Record<string, Book[]>;
				selectionSeedBookIds?: string[];
				authorRelationshipAuthorsByBookId?: AuthorRelationshipAuthorsByBookId;
				dimensionMatchSnapshotsByBookId?: DimensionMatchSnapshotsByBookId;
			} = await res.json();
			if (!Array.isArray(data.books) || typeof data.hasRuns !== 'boolean') {
				throw new Error('Invalid recommendation response');
			}
			return {
				books: data.books,
				flavorEvidenceByBookId: data.flavorEvidenceByBookId ?? {},
				flavorReferenceBooksById: data.flavorReferenceBooksById ?? {},
				hasRuns: data.hasRuns,
				lastRecommendedAt: data.lastRecommendedAt ?? {},
				likedBookPrecedentsByBookId: data.likedBookPrecedentsByBookId ?? {},
				selectionSeedBookIds: data.selectionSeedBookIds ?? [],
				authorRelationshipAuthorsByBookId: data.authorRelationshipAuthorsByBookId ?? {},
				dimensionMatchSnapshotsByBookId: normalizeDimensionMatchSnapshots(
					data.dimensionMatchSnapshotsByBookId
				)
			};
		});
	}

	function handleNotInterested(book: Book) {
		const bid = book.book_id;
		const wasNotInterested = notInterestedStore.has(bid);
		const nowNotInterested = notInterestedStore.toggle(bid, book);
		if (nowNotInterested && !wasNotInterested) {
			if (planToReadStore.has(book.id)) {
				planToReadStore.toggle(book.id, book.book_id, book);
			}
			if (get(ratingsStore).has(book.id)) {
				ratingsStore.removeRating(book.id, book.book_id);
			}
		}
	}

	function handleBookmark(book: Book, id: string) {
		const wasBookmarked = planToReadStore.has(book.id);
		planToReadStore.toggle(id, book.book_id, book);
		if (!wasBookmarked) {
			notInterestedStore.remove(book.book_id);
		}
	}

	function isActiveRouteLoad(loadId: number, loadGeneration: number): boolean {
		return (
			loadId === activeRouteLoadId &&
			loadGeneration === retryGeneration &&
			activeUserId === (get(authStore).user?.id ?? null) &&
			page.url.pathname === '/rate/recommendations' &&
			!page.url.searchParams.get('request_id')?.trim()
		);
	}

	function applyUniquePayload(
		payload: RecommendationsUniquePayload,
		{
			loaded = true,
			persist = false,
			errorMessage = null
		}: { loaded?: boolean; persist?: boolean; errorMessage?: string | null } = {}
	) {
		uniquePayload = payload;
		error = errorMessage;
		viewMode = loaded
			? payload.hasRuns
				? 'history'
				: 'empty'
			: errorMessage
				? 'error'
				: 'loading';
		if (persist) recommendationsPageStore.setUnique(payload);
	}

	function applyCachedSnapshot(snapshot = recommendationsPageStore.getSnapshot()) {
		applyUniquePayload(snapshot.unique, { loaded: snapshot.uniqueLoaded });
		uniqueBooksLoading = !snapshot.uniqueLoaded;
	}

	function retryRecommendations(): void {
		if (!get(authStore).session?.access_token) {
			if (browser) window.location.reload();
			return;
		}

		error = null;
		retryGeneration += 1;
	}

	/** Legacy and external links: ?request_id= opens the shortlist route. */
	$effect(() => {
		if (!browser) return;
		const url = page.url;
		if (url.pathname !== '/rate/recommendations') return;
		const requestId = url.searchParams.get('request_id')?.trim();
		if (!requestId) return;
		const params = new SvelteURLSearchParams({ request_id: requestId });
		if (url.searchParams.get('from') === 'history') params.set('from', 'history');
		void goto(resolve(`/rate/recommendations/shortlist?${params.toString()}`), {
			replaceState: true
		});
	});

	$effect(() => {
		const url = page.url;
		if (url.pathname !== '/rate/recommendations') return;
		if (url.searchParams.get('request_id')?.trim()) return;

		const loadId = ++activeRouteLoadId;
		const loadGeneration = retryGeneration;
		const authLoad = resolveRecommendationsAuthLoad({
			initStatus: $authInitStore.status,
			accessToken: get(authStore).session?.access_token ?? null
		});

		// Do not treat the pre-restore null session as a signed-out state. Invalidate any
		// previous account's response while the layout determines the current session.
		if (authLoad.kind === 'loading') {
			activeUserId = null;
			uniqueBooksLoading = true;
			applyUniquePayload(createEmptyRecommendationsUniquePayload(), { loaded: false });
			return;
		}

		// Re-fetch when the signed-in user changes, not when the access token refreshes alone
		// (e.g. anonymous → permanent on the same user id should keep the current list).
		const userId = authUserId;
		activeUserId = userId;
		recommendationsPageStore.ensureUser(userId);

		const cachedSnapshot = recommendationsPageStore.getSnapshot();
		applyCachedSnapshot(cachedSnapshot);

		if (authLoad.kind !== 'fetch') {
			if (authLoad.kind === 'error') {
				applyUniquePayload(createEmptyRecommendationsUniquePayload(), {
					loaded: false,
					errorMessage: t('recommendations.failedToLoad')
				});
			} else {
				applyUniquePayload(createEmptyRecommendationsUniquePayload(), { loaded: true });
			}
			uniqueBooksLoading = false;
			return;
		}
		const authorizedAccessToken = authLoad.accessToken;

		const refreshUniqueBooks = async (): Promise<void> => {
			if (!cachedSnapshot.uniqueLoaded) {
				uniqueBooksLoading = true;
			}

			try {
				const payload = await fetchUniqueBooks(authorizedAccessToken);
				if (!isActiveRouteLoad(loadId, loadGeneration)) return;
				applyUniquePayload(payload, { persist: true });
			} catch (e) {
				if (!isActiveRouteLoad(loadId, loadGeneration)) return;
				console.error('[recommendations] Failed to load unique recommendations:', e);
				applyUniquePayload(cachedSnapshot.unique, {
					loaded: cachedSnapshot.uniqueLoaded,
					errorMessage: t('recommendations.failedToLoad')
				});
			} finally {
				if (isActiveRouteLoad(loadId, loadGeneration)) {
					uniqueBooksLoading = false;
				}
			}
		};

		void refreshUniqueBooks();
	});
</script>

<svelte:head>
	<title>{t('recommendations.title')} — {t('shared.header.siteName')}</title>
	<meta name="description" content={t('recommendations.metaDescription')} />
</svelte:head>

<div class="recommendations-page">
	<LibraryLoadNotice collections={['ratings', 'bookmarks', 'dismissals']} />
	<nav class="recommendations-page__tabs" aria-label="Recommendation views">
		<a href={resolve('/rate/recommendations')} aria-current="page">For you</a>
		<a href={resolve('/discover')}>Filter books</a>
	</nav>
	{#if viewMode === 'loading'}
		<h1
			class="recommendations-page__title recommendations-page__title--spaced typ-display2 typ-display2--content"
		>
			{t('recommendations.title')}
		</h1>
		<RecommendationsLoading />
	{:else if viewMode === 'error' || viewMode === 'empty'}
		<RecommendationsEmpty
			ratedCount={$ratingsStore.size}
			message={error ?? t('recommendations.noRecommendationsYet')}
			onRetry={error ? retryRecommendations : undefined}
		/>
	{:else if viewMode === 'history'}
		<h1
			class="recommendations-page__title recommendations-page__title--spaced typ-display2 typ-display2--content"
		>
			{t('recommendations.myRecommendations')}
		</h1>

		{#if error}
			<RecommendationLoadNotice onRetry={retryRecommendations} />
		{/if}

		<div class="recommendations-page__toolbar">
			<a class="btn btn--secondary" href={resolve('/choose-books?from=recommendations')}
				>Rank my list</a
			>
			<div class="recommendations-page__sort">
				<span class="recommendations-page__sort-sizer" aria-hidden="true">{sortOptionLabel}</span>
				<select
					id="recommendations-sort"
					class="recommendations-page__sort-select"
					aria-label={t('recommendations.sort.ariaLabel')}
					value={sortOrder}
					onchange={(e) => {
						const v = (e.currentTarget as HTMLSelectElement).value;
						if (isValidRecSortId(v)) setRecSortOrder(v);
					}}
				>
					<option value="newest">{t('recommendations.sort.newest')}</option>
					<option value="oldest">{t('recommendations.sort.oldest')}</option>
				</select>
				<span class="recommendations-page__sort-chevron" aria-hidden="true">
					<ChevronDown size={18} strokeWidth={2} />
				</span>
			</div>
		</div>

		<div class="recommendations-page__unique">
			{#if uniqueBooksLoading}
				<BookCardGridSkeleton
					class="recommendations-page__unique-grid"
					ariaLabel={t('recommendations.allUniqueTitles')}
				/>
			{:else if currentHistoryBooks.length === 0}
				<p class="recommendations-page__empty">{t('recommendations.emptyRecommendedTab')}</p>
			{:else}
				<ul
					class="recommendations-page__unique-grid book-card-grid"
					aria-label={t('recommendations.allUniqueTitles')}
					use:trackGridColumns={(columns) => (gridColumns = columns)}
				>
					{#each currentHistoryBooks as book, i (book.id)}
						<li>
							<BookCard
								context="recommendations"
								flavorEvidence={uniquePayload.flavorEvidenceByBookId?.[book.book_id]}
								flavorReferenceBook={uniquePayload.flavorReferenceBooksById?.[
									String(
										uniquePayload.flavorEvidenceByBookId?.[book.book_id]?.reference_book_id ?? ''
									)
								]}
								{book}
								coverPriority={coverPriorityFor(i, gridColumns)}
								likedBookPrecedents={likedBookPrecedentsForDisplay[book.book_id] ?? []}
								precedentsFromSelection={uniquePayload.selectionSeedBookIds?.includes(
									book.book_id
								) ?? false}
								authorRelationshipAuthors={authorRelationshipAuthorsForDisplay[book.book_id] ?? []}
								dimensionMatches={uniquePayload.dimensionMatchSnapshotsByBookId[book.book_id]
									?.matches ?? []}
								bookmarked={$planToReadStore.has(book.id)}
								onBookmark={(id) => handleBookmark(book, id)}
								currentRating={$ratingsStore.get(book.id) ?? null}
								onRate={(id, value) => {
									ratingsStore.setRating(id, value, book.book_id, book);
								}}
								onRemoveRating={(id) => ratingsStore.removeRating(id, book.book_id)}
								notInterested={$notInterestedStore.has(book.book_id)}
								onNotInterested={() => handleNotInterested(book)}
							/>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
</div>

<style>
	.recommendations-page {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-start;
		width: 100%;
		padding-bottom: var(--space-8);
	}
	.recommendations-page__tabs {
		display: flex;
		justify-content: center;
		gap: var(--space-4);
		margin-bottom: var(--space-5);
	}
	.recommendations-page__tabs a {
		color: var(--color-text-muted);
		padding: var(--space-2);
		text-decoration: none;
		border-bottom: 2px solid transparent;
	}
	.recommendations-page__tabs a[aria-current='page'] {
		color: var(--color-text);
		border-color: var(--color-text);
	}
	.recommendations-page__title {
		margin: 0 0 var(--space-3) 0;
		text-align: center;
	}
	.recommendations-page__title--spaced {
		margin-bottom: var(--space-8);
	}
	.recommendations-page__toolbar {
		display: flex;
		gap: var(--space-4);
		align-items: center;
		flex-wrap: wrap;
		justify-content: flex-end;
		align-self: stretch;
		margin: 0 0 var(--space-5) 0;
	}
	.recommendations-page__sort {
		position: relative;
		display: inline-flex;
		align-items: stretch;
		flex-shrink: 0;
		max-width: 100%;
		vertical-align: middle;
		border-radius: var(--radius-pill);
		background: transparent;
		cursor: pointer;
		transition: background 0.15s ease;
	}
	.recommendations-page__sort:hover {
		background: var(--color-interactive-hover-subtle);
	}
	.recommendations-page__sort-sizer {
		display: inline-block;
		padding: var(--chrome-menu-padding-block)
			calc(var(--chrome-menu-padding-inline) + var(--space-1) + 1.125rem)
			var(--chrome-menu-padding-block) var(--chrome-menu-padding-inline);
		font-family: var(--typ-interactive-2-font-family);
		font-size: var(--typ-interactive-2-font-size);
		font-weight: var(--typ-interactive-2-font-weight);
		line-height: var(--typ-interactive-2-line-height);
		letter-spacing: var(--typ-interactive-2-letter-spacing);
		white-space: nowrap;
		visibility: hidden;
		pointer-events: none;
	}
	.recommendations-page__sort-select {
		appearance: none;
		-webkit-appearance: none;
		position: absolute;
		inset: 0;
		box-sizing: border-box;
		width: 100%;
		height: 100%;
		margin: 0;
		min-width: 0;
		padding: var(--chrome-menu-padding-block)
			calc(var(--chrome-menu-padding-inline) + var(--space-1) + 1.125rem)
			var(--chrome-menu-padding-block) var(--chrome-menu-padding-inline);
		font-family: var(--typ-interactive-2-font-family);
		font-size: var(--typ-interactive-2-font-size);
		font-weight: var(--typ-interactive-2-font-weight);
		line-height: var(--typ-interactive-2-line-height);
		letter-spacing: var(--typ-interactive-2-letter-spacing);
		color: var(--color-text-muted);
		background: transparent;
		border: none;
		border-radius: inherit;
		cursor: pointer;
		transition: color 0.15s ease;
	}
	.recommendations-page__sort:hover .recommendations-page__sort-select {
		color: var(--color-text);
	}
	.recommendations-page__sort-select:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.recommendations-page__sort-chevron {
		position: absolute;
		right: var(--chrome-menu-padding-inline);
		top: 50%;
		transform: translateY(-50%);
		display: flex;
		color: var(--color-text-muted);
		pointer-events: none;
	}
	.recommendations-page__sort:hover .recommendations-page__sort-chevron {
		color: var(--color-text);
	}
	.recommendations-page__empty {
		color: var(--color-text-muted);
		margin: 0;
		text-align: start;
	}
	.recommendations-page__unique {
		align-self: stretch;
		min-width: 0;
		margin-bottom: var(--space-8);
	}
	.recommendations-page__unique-grid {
		list-style: none;
		margin: 0;
		padding: 0;
	}
</style>
