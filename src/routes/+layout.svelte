<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { setOpenBugReportContext } from '$lib/bugReportContext';
	import {
		createFooterSupplementController,
		setFooterSupplementContext
	} from '$lib/footerSupplementContext';
	import { get } from 'svelte/store';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { MAINTENANCE_ON, isAllowedDuringMaintenance } from '$lib/maintenance';
	import { fade } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import {
		prefersReducedMotion,
		shouldMainNavPageTransition
	} from '$lib/navigation/mainNavTransition';
	import { page } from '$app/state';
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';
	import FontPreloads from '$lib/components/FontPreloads.svelte';
	import { t } from '$lib/copy';
	import SkipLink from '$lib/components/SkipLink.svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import AppFooter from '$lib/components/AppFooter.svelte';
	import BugReportModal from '$lib/components/BugReportModal.svelte';
	import SaveAccountPrompt from '$lib/components/SaveAccountPrompt.svelte';
	import LibrarySaveNotice from '$lib/components/LibrarySaveNotice.svelte';
	import { librarySaves } from '$lib/stores/librarySaves';
	import { selectionCandidates } from '$lib/recommendations/selectionCandidates';
	import { loadBookmarkDetails } from '$lib/auth/load-bookmarks';
	import { createLayoutAuthController } from '$lib/auth/bootstrap-auth';
	import { AUTH_SIGNED_IN_EVENT } from '$lib/auth/completeAuthSuccess';
	import { isRateShellPath } from '$lib/navigation/rateShell';
	import { getSupabase } from '$lib/supabase';
	import { createBrowserRateFeedController, setRateFeedContext } from '$lib/feed/rateFeedContext';
	import {
		authStore,
		authReady,
		clearPasswordRecoveryFlag,
		isAnonymousOrSignedOut,
		markAuthInitReady
	} from '$lib/stores/auth';
	import { shortlistSavePromptStore } from '$lib/stores/shortlistSavePrompt';
	import {
		LIBRARY_ID_COLLECTIONS,
		clearUserLibraryHydration,
		registerUserLibraryDetailsLoader,
		registerUserLibraryIdsLoader,
		scheduleUserLibraryDetailsLoad,
		unregisterUserLibraryDetailsLoader,
		unregisterUserLibraryIdsLoader
	} from '$lib/stores/userLibrary';
	import { libraryLoads } from '$lib/stores/libraryLoads';
	import { createLibrarySnapshotController } from '$lib/stores/librarySnapshot';
	import {
		recommendationsCountStore,
		refreshRecommendationsCountFromApi
	} from '$lib/stores/recommendationsCount';
	import { GOODREADS_IMPORT_COMPLETE_EVENT } from '$lib/goodreads/runImport';
	import { bookmarksPageStore } from '$lib/stores/bookmarksPage';
	import { recommendationsPageStore } from '$lib/stores/recommendationsPage';
	import {
		attachLibraryPersistence,
		createLibraryLoadCoordinator,
		loadUserLibraryDetails,
		reloadUserLibraryAfterMigration,
		resetUserLibraryOnSignOut,
		startUserLibraryIdsLoad
	} from '$lib/auth/user-library-loaders';

	let { children } = $props();

	// Context keeps mutable feed data inside this layout, including during SSR.
	const rateFeed = createBrowserRateFeedController();
	setRateFeedContext(rateFeed);
	onMount(() => {
		let previousOwner: string | null = null;
		const unsubscribe = authStore.subscribe(({ user, session }) => {
			const owner = session && user ? user.id : null;
			if (!owner && previousOwner) rateFeed.clearPersisted(previousOwner);
			previousOwner = owner;
			rateFeed.setOwner(owner, {
				retainPublicBooks: user?.is_anonymous === true
			});
		});
		window.addEventListener('pagehide', rateFeed.flushSnapshot);
		return () => {
			unsubscribe();
			window.removeEventListener('pagehide', rateFeed.flushSnapshot);
		};
	});
	onDestroy(() => rateFeed.destroy());

	let bugModalOpen = $state(false);
	let bugModalRestoreFocusTarget = $state<HTMLElement | null>(null);
	let pageEnterTransition = $state(false);

	function openBugModal(restoreFocusTarget?: HTMLElement | null) {
		bugModalRestoreFocusTarget =
			restoreFocusTarget instanceof HTMLElement
				? restoreFocusTarget
				: document.activeElement instanceof HTMLElement
					? document.activeElement
					: null;
		bugModalOpen = true;
	}

	function closeBugModal() {
		bugModalOpen = false;
	}

	setOpenBugReportContext(openBugModal);

	const footerSupplement = createFooterSupplementController();
	setFooterSupplementContext(footerSupplement);
	let footerSupplementText = $state<string | null>(null);
	const unsubscribeFooterSupplement = footerSupplement.subscribe((text) => {
		footerSupplementText = text;
	});
	onDestroy(unsubscribeFooterSupplement);

	function skipToRateBottomBar(e: MouseEvent) {
		e.preventDefault();
		const el = document.getElementById('rate-bottom-bar');
		el?.scrollIntoView({ block: 'nearest' });
		el?.focus({ preventScroll: true });
	}

	const isErrorPage = $derived(page.status >= 400);
	const isLandingShell = $derived(page.url.pathname === '/' || isErrorPage);
	const isShortlistShell = $derived(
		!isErrorPage && page.url.pathname === '/rate/recommendations/shortlist'
	);

	const showSaveAccountPrompt = $derived.by(() => {
		if (!$shortlistSavePromptStore || !$authReady || !$isAnonymousOrSignedOut) return false;
		if (page.url.pathname !== '/rate/recommendations') return false;
		return !page.url.searchParams.get('request_id')?.trim();
	});

	/**
	 * Wide `main` shell: routes with `.book-card-grid` (more columns on large screens) plus
	 * `/lab`, where the map wants the full viewport width.
	 */
	const isBookGridShell = $derived.by(() => {
		const pathname = page.url.pathname;
		if (isShortlistShell || isErrorPage) return false;
		return (
			pathname === '/my-bookshelf' ||
			pathname === '/not-interested' ||
			pathname === '/faq' ||
			pathname === '/rate' ||
			pathname === '/discover' ||
			pathname === '/choose-books' ||
			pathname.startsWith('/rate/') ||
			pathname.startsWith('/lab') ||
			pathname.startsWith('/books/')
		);
	});

	const showAppFooter = $derived.by(() => {
		if (isErrorPage) return true;
		const pathname = page.url.pathname;
		if (isShortlistShell) return false;
		if (pathname === '/rate/recommendations' || pathname === '/discover') return true;
		return pathname !== '/rate' && !pathname.startsWith('/rate/');
	});

	const libraryCoordinator = createLibraryLoadCoordinator();
	const hadUserBefore = { current: false };
	const persistenceUserId = { current: null as string | null };
	const libraryHydratedForUserId = { current: null as string | null };
	let recommendationsCountLoadedForUserId: string | null = null;
	let activeLibraryLoadRequestId = 0;
	const librarySnapshots = createLibrarySnapshotController(async () => {
		const supabase = getSupabase();
		const user = get(authStore).user;
		if (!supabase || !user?.id || librarySaves.getOwner() !== user.id) return;
		rateFeed.invalidatePrepared();
		activeLibraryLoadRequestId = startUserLibraryIdsLoad(
			supabase,
			user.id,
			libraryCoordinator,
			libraryHydratedForUserId
		);
		await libraryLoads.retry(LIBRARY_ID_COLLECTIONS);
		selectionCandidates.invalidate();
		if (bookmarksPageStore.getSnapshot().loaded) void loadBookmarkDetails(user.id, true);
	});
	onMount(() => librarySnapshots.mount());

	function reloadLibraryForCurrentUser(): void {
		const supabase = getSupabase();
		const user = get(authStore).user;
		if (!supabase || !user?.id) return;
		selectionCandidates.invalidate();

		activeLibraryLoadRequestId = reloadUserLibraryAfterMigration(
			supabase,
			user.id,
			libraryCoordinator,
			libraryHydratedForUserId,
			persistenceUserId
		);
		scheduleUserLibraryDetailsLoad(user.id);
		if (bookmarksPageStore.getSnapshot().loaded) void loadBookmarkDetails(user.id, true);
	}

	onMount(() => {
		librarySaves.initialize();
		const unsubscribeSaved = librarySaves.onBookSaved(() => {
			rateFeed.invalidatePrepared();
			void librarySaves.flush().catch(() => undefined);
		});

		const supabaseClient = getSupabase();
		if (!supabaseClient) {
			markAuthInitReady();
			return unsubscribeSaved;
		}

		const authController = createLayoutAuthController(supabaseClient);
		const unmountAuth = authController.mount();

		registerUserLibraryIdsLoader((userId) => {
			const supabase = getSupabase();
			if (!supabase || get(authStore).user?.id !== userId) return;
			if (libraryHydratedForUserId.current === userId) return;
			activeLibraryLoadRequestId = startUserLibraryIdsLoad(
				supabase,
				userId,
				libraryCoordinator,
				libraryHydratedForUserId
			);
		});
		registerUserLibraryDetailsLoader((userId) => {
			const supabase = getSupabase();
			if (!supabase || get(authStore).user?.id !== userId) return;
			if (page.url.pathname === '/choose-books') return;
			void loadUserLibraryDetails(supabase, userId, activeLibraryLoadRequestId, libraryCoordinator);
		});

		const onSignedIn = () => {
			const user = get(authStore).user;
			const token = get(authStore).session?.access_token ?? null;
			if (!user?.id || !token) return;
			recommendationsCountLoadedForUserId = null;
			if (page.url.pathname === '/choose-books') return;
			void refreshRecommendationsCountFromApi(token).then((ok) => {
				if (ok && get(authStore).user?.id === user.id) {
					recommendationsCountLoadedForUserId = user.id;
				}
			});
		};
		window.addEventListener(AUTH_SIGNED_IN_EVENT, onSignedIn);

		const onGoodreadsImportComplete = () => reloadLibraryForCurrentUser();
		window.addEventListener(GOODREADS_IMPORT_COMPLETE_EVENT, onGoodreadsImportComplete);

		return () => {
			unsubscribeSaved();
			unmountAuth();
			unregisterUserLibraryIdsLoader();
			unregisterUserLibraryDetailsLoader();
			window.removeEventListener(AUTH_SIGNED_IN_EVENT, onSignedIn);
			window.removeEventListener(GOODREADS_IMPORT_COMPLETE_EVENT, onGoodreadsImportComplete);
		};
	});

	beforeNavigate((navigation) => {
		const { from, to } = navigation;
		// Keep client-side navigation inside the allowlist while in maintenance mode.
		if (MAINTENANCE_ON && to && !isAllowedDuringMaintenance(to.url.pathname)) {
			navigation.cancel();
			const homeHref = resolve('/');
			if (to.url.pathname !== homeHref) void goto(homeHref);
			return;
		}
		pageEnterTransition =
			shouldMainNavPageTransition(from?.url.pathname ?? '', to?.url.pathname ?? '') &&
			!prefersReducedMotion();
	});

	afterNavigate(({ from, to }) => {
		if (
			from?.url.pathname === '/auth/reset-password' &&
			to?.url.pathname !== '/auth/reset-password'
		) {
			clearPasswordRecoveryFlag();
		}
		if (
			from?.url.pathname === '/rate/recommendations/shortlist' &&
			to?.url.pathname === '/rate/recommendations' &&
			!to.url.searchParams.get('request_id')?.trim() &&
			get(isAnonymousOrSignedOut)
		) {
			shortlistSavePromptStore.show();
		}
	});

	$effect(() => {
		if (!$isAnonymousOrSignedOut) {
			shortlistSavePromptStore.dismiss();
		}
	});

	$effect(() => {
		const session = $authStore.session;
		const user = $authStore.user;
		const supabase = typeof window !== 'undefined' ? getSupabase() : null;

		if (!supabase) return;

		const hasUser = !!(session && user);

		if (!hasUser) {
			librarySnapshots.activate(null);
			libraryCoordinator.nextRequest();
			const previousUserId = persistenceUserId.current;
			persistenceUserId.current = null;
			libraryHydratedForUserId.current = null;
			recommendationsCountLoadedForUserId = null;
			resetUserLibraryOnSignOut(hadUserBefore, previousUserId);
			bookmarksPageStore.reset();
			recommendationsPageStore.reset();
			recommendationsCountStore.set(0);
			clearUserLibraryHydration();
			return;
		}

		hadUserBefore.current = true;
		attachLibraryPersistence(supabase, user.id, persistenceUserId);

		const pathname = page.url.pathname;
		if (libraryHydratedForUserId.current !== user.id) {
			// Restore complete interaction collections before starting background revalidation.
			bookmarksPageStore.ensureUser(user.id);
			librarySnapshots.activate(user.id);
			activeLibraryLoadRequestId = startUserLibraryIdsLoad(
				supabase,
				user.id,
				libraryCoordinator,
				libraryHydratedForUserId
			);
		}

		const token = session.access_token ?? null;

		if (pathname !== '/choose-books') scheduleUserLibraryDetailsLoad(user.id);
		if (
			token &&
			recommendationsCountLoadedForUserId !== user.id &&
			!isRateShellPath(pathname) &&
			pathname !== '/choose-books'
		) {
			const userId = user.id;
			void refreshRecommendationsCountFromApi(token).then((ok) => {
				if (ok && get(authStore).user?.id === userId) {
					recommendationsCountLoadedForUserId = userId;
				}
			});
		}
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<FontPreloads />
<SkipLink />
{#if page.url.pathname === '/rate'}
	<a
		href="#rate-bottom-bar"
		class="skip-link skip-link--rate-bottom-bar"
		onclick={skipToRateBottomBar}
	>
		{t('rate.skipToBottomBar')}
	</a>
{/if}
<div
	class="app-chrome"
	class:app-chrome--landing={isLandingShell}
	class:app-chrome--lab-index={page.url.pathname === '/lab'}
	class:app-chrome--shortlist={isShortlistShell}
	class:app-chrome--author-connections={page.url.pathname === '/lab/author-connections'}
	class:app-chrome--book-search={page.url.pathname === '/lab/book-search'}
	class:app-chrome--author-prominence={page.url.pathname === '/lab/author-prominence'}
>
	{#if !isShortlistShell}
		<AppHeader onOpenBugReport={openBugModal} />
	{/if}
	<main
		id="main"
		class:rate-page={!isErrorPage && page.url.pathname === '/rate'}
		class:landing-page={isLandingShell}
		class:shortlist-page-main={isShortlistShell}
		class:main-book-grid-shell={isBookGridShell}
	>
		<div class="main-min">
			<!-- Enabling the next page's fade must not remount the current page while code loads. -->
			<!-- Book pages update their content in place so the series strip can retain its covers. -->
			{#key page.route.id === '/books/[slug]' ? page.route.id : page.url.pathname}
				<div
					class="page-enter"
					in:fade={{ duration: pageEnterTransition ? 150 : 0, easing: cubicOut }}
				>
					{@render children()}
				</div>
			{/key}
		</div>
	</main>
	{#if showAppFooter}
		<AppFooter onOpenBugReport={openBugModal} supplement={footerSupplementText} />
	{/if}
</div>
<BugReportModal
	open={bugModalOpen}
	onClose={closeBugModal}
	restoreFocusTarget={bugModalRestoreFocusTarget}
/>
<SaveAccountPrompt open={showSaveAccountPrompt} />
<LibrarySaveNotice />

<style>
	.app-chrome {
		display: flex;
		flex-direction: column;
		width: 100%;
		/* Matches AppHeader __inner: min-height 3.25rem + vertical padding (2× --space-3) */
		--app-header-chrome-height: 4.75rem;
	}
	.app-chrome--author-connections,
	.app-chrome--author-prominence {
		position: relative;
		height: 100dvh;
		min-height: 0;
		overflow: hidden;
	}
	.app-chrome--author-connections > :global(.app-header),
	.app-chrome--author-connections > :global(.app-footer),
	.app-chrome--author-prominence > :global(.app-header),
	.app-chrome--author-prominence > :global(.app-footer) {
		flex: 0 0 auto;
	}
	.app-chrome--author-connections :global(main.main-book-grid-shell) {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		min-height: 0;
		padding-bottom: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.app-chrome--author-prominence :global(main.main-book-grid-shell) {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		min-height: 0;
		padding-bottom: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.app-chrome--author-connections .main-min,
	.app-chrome--author-connections .page-enter,
	.app-chrome--author-prominence .main-min,
	.app-chrome--author-prominence .page-enter {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		min-height: 0;
	}
	/* Short pages whose footer sits at the viewport bottom instead of below the fold. */
	.app-chrome--landing,
	.app-chrome--lab-index {
		min-height: 100dvh;
	}
	.app-chrome :global(main) {
		min-width: 0;
		width: 100%;
	}
	.app-chrome--landing :global(main),
	.app-chrome--lab-index :global(main) {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.main-min {
		min-width: 0;
		min-height: calc(100dvh - var(--app-header-chrome-height));
	}
	.app-chrome--landing .main-min,
	.app-chrome--lab-index .main-min {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.page-enter {
		min-height: 0;
		min-width: 0;
		width: 100%;
	}
	.app-chrome--landing .page-enter,
	.app-chrome--lab-index .page-enter {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.app-chrome--shortlist {
		min-height: 100dvh;
	}
	.app-chrome--shortlist :global(main.shortlist-page-main) {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		padding: 0;
		max-width: none;
	}
	.app-chrome--shortlist .main-min {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.app-chrome--shortlist .page-enter {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	@media (min-width: 768px) {
		.app-chrome--book-search {
			height: 100dvh;
			min-height: 0;
			overflow: hidden;
		}
		.app-chrome--book-search > :global(.app-header),
		.app-chrome--book-search > :global(.app-footer) {
			flex: 0 0 auto;
		}
		.app-chrome--book-search :global(main.main-book-grid-shell) {
			display: flex;
			flex: 1;
			flex-direction: column;
			min-height: 0;
			overflow: hidden;
			padding-block: 8px;
		}
		.app-chrome--book-search .main-min,
		.app-chrome--book-search .page-enter {
			display: flex;
			flex: 1;
			flex-direction: column;
			min-height: 0;
		}
	}
</style>
