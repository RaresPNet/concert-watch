// Pages that load their dates with a script, opened in Cloudflare's headless browser. It is free, and stops
// at 10 minutes a day. The app stops earlier, and notes the time of each call in the database before it starts.

import { dayOf } from './reading';
import { PUBLIC_PATTERN, publicUrl, USER_AGENT } from './web';

/** The browser time of one UTC day. */
const DAY_MS = 6 * 60_000;
/** The most that one call may take. It counts in full until the call says what it took. */
const CALL_MS = 20_000;
/** How long the page may load. Then the browser gives what it has. */
const LOAD_MS = 12_000;
/** How often one page is opened in one day, so that "Read again" cannot use up the time of the others. */
export const PAGE_CALLS = 3;
/** Longer pages are cut, as in the normal fetch. */
const MAX_LENGTH = 2_000_000;

/** The browser gave nothing, the time of the day is used up, or this page was opened too often. */
export type NoAnswer = 'unrendered' | 'used_up' | 'too_often';
/** `answered` is false when the browser does not know that the page itself answered without an error. */
type Answer = { html: string; answered: boolean };

/** Opens a page, and gives its HTML after its scripts have run. */
export async function render(env: Env, source: number, url: string, now: number): Promise<Answer | NoAnswer> {
	const day = dayOf(now);
	// One statement, so that two runs at once cannot both take the last of the time.
	const call = await env.DB.prepare(
		`INSERT INTO browser_calls (source_id, day, ms) SELECT ?1, ?2, ?3
		WHERE (SELECT coalesce(sum(ms), 0) FROM browser_calls WHERE day = ?2) + ?3 <= ?4
			AND (SELECT count(*) FROM browser_calls WHERE day = ?2 AND source_id = ?1) < ?5 RETURNING id`,
	)
		.bind(source, day, CALL_MS, DAY_MS, PAGE_CALLS)
		.first<{ id: number }>();
	if (!call) {
		const { calls } = (await env.DB.prepare('SELECT count(*) AS calls FROM browser_calls WHERE day = ? AND source_id = ?').bind(day, source).first<{ calls: number }>())!;
		return calls < PAGE_CALLS ? 'used_up' : 'too_often';
	}
	let timer;
	const tooSlow = new Promise<NoAnswer>((resolve) => (timer = setTimeout(resolve, CALL_MS, 'unrendered')));
	try {
		return await Promise.race([ask(env, call.id, url), tooSlow]);
	} catch (error) {
		console.log(`The browser failed: ${error instanceof Error ? error.name : 'unknown'}`);
		return 'unrendered';
	} finally {
		clearTimeout(timer);
	}
}

async function ask(env: Env, call: number, url: string): Promise<Answer | NoAnswer> {
	const response = await env.BROWSER.quickAction('content', {
		url,
		userAgent: USER_AGENT,
		// Until nothing loads any more: with one request left, that one can be the list.
		gotoOptions: { waitUntil: 'networkidle0', timeout: LOAD_MS },
		bestAttempt: true,
		actionTimeout: CALL_MS,
		allowRequestPattern: [PUBLIC_PATTERN],
		rejectResourceTypes: ['image', 'media', 'font', 'stylesheet'],
	});
	const took = (ms: number) => env.DB.prepare('UPDATE browser_calls SET ms = ? WHERE id = ?').bind(ms, call).run();
	if (response.status === 429) {
		await took(DAY_MS);
		return 'used_up';
	}
	const used = response.headers.get('x-browser-ms-used') ?? '';
	if (/^\d+(\.\d+)?$/.test(used)) await took(Math.ceil(Number(used)));
	if (!response.ok) {
		console.log(`The browser failed with status ${response.status}`);
		return 'unrendered';
	}
	const { result, meta } = await response.json<{ result: string; meta?: { status?: number; finalUrl?: string } }>();
	const status = meta?.status || 0;
	// Such as the page of a bot check. The app does not try to get past one.
	if (status >= 400 || (meta?.finalUrl && !publicUrl(meta.finalUrl))) return 'unrendered';
	return { html: result.slice(0, MAX_LENGTH), answered: status >= 200 };
}
