// Pages that load their dates with a script, opened in Cloudflare's headless browser. It is free, and stops
// at 10 minutes a day. The app stops earlier, and notes the time of each call in the database before it starts.
// The scheduled checks and the pages that Claude asks for share that time.

import { dayOf } from './reading';
import { MAX_PAGE, PUBLIC_PATTERN, publicUrl, USER_AGENT } from './web';

/** The browser time of one UTC day. */
const DAY_MS = 6 * 60_000;
/** Of that time, what the pages that Claude asks for may take. */
const CLAUDE_MS = 2 * 60_000;
/** In `browser_calls`, the source of a call that Claude asked for. No page to watch has it. */
export const CLAUDE = 0;
/** The most that one call may take. It counts in full until the call says what it took. */
const CALL_MS = 20_000;
/** How long the page may load. Then the browser gives what it has. */
const LOAD_MS = 12_000;
/** How often one page is opened in one day, so that "Read again" cannot use up the time of the others. */
export const PAGE_CALLS = 3;

/** The browser gave nothing, the time of the day is used up, this page was opened too often, or it is busy for some seconds. */
export type NoAnswer = 'unrendered' | 'used_up' | 'too_often' | 'busy';
/**
 * `answered` is false when the browser does not know that the page itself answered without an error. `url` is
 * where the browser ended up, when it says so. `cut` is whether the page was longer, as in the normal fetch.
 * `image` is a screenshot, as a base64 JPEG.
 */
type Answer = { html: string; answered: boolean; cut: boolean; url?: string; image?: string };

/** Opens a page, and gives its HTML after its scripts have run, and with `screenshot` also a picture of it. */
export async function render(env: Env, source: number, url: string, now: number, screenshot = false): Promise<Answer | NoAnswer> {
	const day = dayOf(now);
	// One statement, so that two runs at once cannot both take the last of the time.
	const call = await env.DB.prepare(
		`INSERT INTO browser_calls (source_id, day, ms) SELECT ?1, ?2, ?3
		WHERE (SELECT coalesce(sum(ms), 0) FROM browser_calls WHERE day = ?2) + ?3 <= ?4
			AND iif(?1 = ${CLAUDE},
				(SELECT coalesce(sum(ms), 0) FROM browser_calls WHERE day = ?2 AND source_id = ?1) + ?3 <= ?6,
				(SELECT count(*) FROM browser_calls WHERE day = ?2 AND source_id = ?1) < ?5)
		RETURNING id`,
	)
		.bind(source, day, CALL_MS, DAY_MS, PAGE_CALLS, CLAUDE_MS)
		.first<{ id: number }>();
	if (!call) {
		if (source === CLAUDE) return 'used_up';
		const { calls } = (await env.DB.prepare('SELECT count(*) AS calls FROM browser_calls WHERE day = ? AND source_id = ?').bind(day, source).first<{ calls: number }>())!;
		return calls < PAGE_CALLS ? 'used_up' : 'too_often';
	}
	// A call for Claude runs inside the connector, whose address holds its key: there, nothing is logged.
	const log = (line: string) => void (source === CLAUDE || console.log(line));
	let timer;
	const tooSlow = new Promise<NoAnswer>((resolve) => (timer = setTimeout(resolve, CALL_MS, 'unrendered')));
	try {
		return await Promise.race([ask(env, call.id, url, screenshot, log), tooSlow]);
	} catch (error) {
		log(`The browser failed: ${error instanceof Error ? error.name : 'unknown'}`);
		return 'unrendered';
	} finally {
		clearTimeout(timer);
	}
}

async function ask(env: Env, call: number, url: string, screenshot: boolean, log: (line: string) => void): Promise<Answer | NoAnswer> {
	const options = {
		url,
		userAgent: USER_AGENT,
		// Until nothing loads any more: with one request left, that one can be the list.
		gotoOptions: { waitUntil: 'networkidle0' as const, timeout: LOAD_MS },
		bestAttempt: true,
		actionTimeout: CALL_MS,
		allowRequestPattern: [PUBLIC_PATTERN],
	};
	// One call gives both, because the free plan allows one each 10 seconds. A picture needs what a person sees.
	const response = screenshot
		? await env.BROWSER.quickAction('snapshot', {
				...options,
				formats: ['content', 'screenshot'],
				// High enough for a long list, and small enough to be looked at whole.
				viewport: { width: 1000, height: 2000 },
				screenshotOptions: { type: 'jpeg', quality: 60 },
				rejectResourceTypes: ['media'],
			})
		: await env.BROWSER.quickAction('content', { ...options, rejectResourceTypes: ['image', 'media', 'font', 'stylesheet'] });
	const took = (ms: number) => env.DB.prepare('UPDATE browser_calls SET ms = ? WHERE id = ?').bind(ms, call).run();
	if (response.status === 429) {
		// Too many calls in 10 seconds (code 2001) is not the end of the time of the day. Nothing was used.
		if (/\b2001\b|rate limit/i.test(await response.text())) {
			await env.DB.prepare('DELETE FROM browser_calls WHERE id = ?').bind(call).run();
			return 'busy';
		}
		await took(DAY_MS);
		return 'used_up';
	}
	const used = response.headers.get('x-browser-ms-used') ?? '';
	if (/^\d+(\.\d+)?$/.test(used)) await took(Math.ceil(Number(used)));
	if (!response.ok) {
		log(`The browser failed with status ${response.status}`);
		return 'unrendered';
	}
	const { result, meta } = await response.json<{ result: string | { content: string; screenshot: string }; meta?: { status?: number; finalUrl?: string } }>();
	const status = meta?.status || 0;
	// Such as the page of a bot check. The app does not try to get past one.
	if (status >= 400 || (meta?.finalUrl && !publicUrl(meta.finalUrl))) return 'unrendered';
	const { content, screenshot: image } = typeof result === 'string' ? { content: result, screenshot: undefined } : result;
	return { html: content.slice(0, MAX_PAGE), cut: content.length > MAX_PAGE, answered: status >= 200, url: meta?.finalUrl, image };
}
