import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from '$lib/supabase';
import type { Book } from '$lib/types/book';
import { resolveBooksByIdsInOrder } from '$lib/search/resolveBooksFromSupabase';

export class AuthorProminenceCatalogLoader {
	private readonly supabase: SupabaseClient | null;
	private readonly cache = new Map<string, Promise<Book>>();

	constructor(supabase: SupabaseClient | null = getSupabase()) {
		this.supabase = supabase;
	}

	get cachedBookCount(): number {
		return this.cache.size;
	}

	/**
	 * Resolve several books in one request, for callers that know the whole set up front —
	 * every volume of a series, say. Results share the single-book cache, so a book already
	 * loaded is not requested again and a later single `load` of any of these is free.
	 */
	loadMany(bookUlids: string[]): Promise<Array<Book | null>> {
		const normalized = bookUlids.map((ulid) => ulid.trim().toUpperCase());
		const missing = [...new Set(normalized.filter((ulid) => ulid && !this.cache.has(ulid)))];
		this.cacheMissing(missing);
		// A book the catalog does not carry resolves to null: one absent volume must not take
		// the rest of the set down with it.
		return Promise.all(normalized.map((ulid) => this.cache.get(ulid)?.catch(() => null) ?? null));
	}

	load(bookUlid: string): Promise<Book> {
		const normalizedUlid = bookUlid.trim().toUpperCase();
		if (!normalizedUlid) return Promise.reject(new Error('A book ULID is required.'));

		const cached = this.cache.get(normalizedUlid);
		if (cached) return cached;
		if (!this.supabase) {
			return Promise.reject(new Error('The book catalog is unavailable in this browser.'));
		}

		this.cacheMissing([normalizedUlid]);
		return this.cache.get(normalizedUlid)!;
	}

	private cacheMissing(ulids: string[]): void {
		if (!this.supabase || ulids.length === 0) return;
		const request = resolveBooksByIdsInOrder(this.supabase, ulids, undefined, {
			includeAwards: true
		}).then((books) => new Map(books.map((book) => [book.book_id.toUpperCase(), book])));
		for (const ulid of ulids) {
			const entry = request
				.then((books) => {
					const book = books.get(ulid);
					if (!book) throw new Error(`Book not found for catalog id ${ulid}.`);
					return book;
				})
				.catch((error) => {
					if (this.cache.get(ulid) === entry) this.cache.delete(ulid);
					throw error;
				});
			this.cache.set(ulid, entry);
		}
	}

	destroy(): void {
		this.cache.clear();
	}
}

export function createAuthorProminenceCatalogLoader(
	supabase: SupabaseClient | null = getSupabase()
): AuthorProminenceCatalogLoader {
	return new AuthorProminenceCatalogLoader(supabase);
}
