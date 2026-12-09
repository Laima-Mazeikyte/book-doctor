import { SvelteURL } from 'svelte/reactivity';

export const pageState = $state<{
	url: URL;
	state: App.PageState;
	data: { errorQuoteSeed: number };
}>({
	url: new SvelteURL('http://localhost/discover'),
	state: {},
	data: { errorQuoteSeed: 9 }
});
