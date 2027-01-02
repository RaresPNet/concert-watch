// A page that Claude cannot open itself, opened by the app for a job that Claude holds. What it gives back
// comes from outside. It runs inside the connector, so nothing here may log.

import { CLAUDE, render, type NoAnswer } from './browser';
import { MIN_TEXT, readable } from './extract';
import { JOB_PAGES, takePage } from './jobs';
import { openPage, publicUrl } from './web';

export type Visit = { job_id: number; url: string; browser?: boolean; screenshot?: boolean };
type Page = ReturnType<typeof readable> & { url: string; read_with: 'plain fetch' | 'full browser' };

const NOT_PUBLIC = 'The app does not open this address: it is not a public web page, or it sends on to one that is not.';
const REFUSED = {
	gone: 'You are not holding that job: it is finished, it timed out or it does not exist.',
	limit: `This job has used its ${JOB_PAGES} pages.`,
};
const NO_BROWSER: Record<NoAnswer, string> = {
	unrendered: 'The full browser could not open this page: the site may have refused it. Do not try to get round that.',
	used_up: 'The time of the full browser is used up for today.',
	too_often: 'The full browser opened this page often enough today.',
	busy: 'The full browser is busy. Wait 15 seconds before you ask for it again.',
};

/** The page, and its screenshot as a base64 JPEG when asked for. Text is why there is none. */
export async function visit(env: Env, { job_id, url, browser, screenshot }: Visit): Promise<string | { page: Page; image?: string }> {
	const address = publicUrl(url);
	if (!address) return NOT_PUBLIC;
	const refused = await takePage(env, job_id);
	if (refused) return REFUSED[refused];

	// Always first, so that a site that refuses the app is not tried again with the browser.
	let html = '';
	let end = address;
	const opened = await openPage(address, (text, _headers, at) => {
		[html, end] = [text, at];
	});
	if (opened === 'refused') return NOT_PUBLIC;
	if (opened !== 'opened') return 'The app could not open this page either: the site refused it, did not answer or gave no web page. Do not try to get round that.';
	const plain: Page = { url: end, read_with: 'plain fetch', ...readable(html, end) };
	if (!browser && !screenshot && plain.text.length >= MIN_TEXT) return { page: plain };

	const answer = await render(env, CLAUDE, end, Date.now(), screenshot);
	if (typeof answer === 'string') return { page: { ...plain, note: [NO_BROWSER[answer], plain.note].filter(Boolean).join(' ') } };
	const final = answer.url ?? end;
	return { page: { url: final, read_with: 'full browser', ...readable(answer.html, final) }, image: answer.image };
}
