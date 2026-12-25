// The decisions behind scripts/queue.mjs, without any network access, so they can be tested.

const NOT_FOR_THE_LOOP = ['draft', 'human', 'epic', 'blocked', 'in-progress', 'in-review'];

const labelNames = (issue) => issue.labels.map((label) => label.name);

/** Issue numbers in the "Depends on" section, or null when the section is missing or empty. */
export function dependencies(body) {
	const text = (body ?? '').replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '');
	const section = /^## Depends on[ \t]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text)?.[1].trim();
	if (!section) return null;
	const numbers = [...section.matchAll(/#(\d+)/g)].map((match) => Number(match[1]));
	if (numbers.length === 0 && !/^nothing\b/i.test(section)) return null;
	return numbers;
}

/** The lowest-numbered approved issue that can start now, and why the others cannot. */
export function pickNext(openIssues, owner) {
	const open = new Set(openIssues.map((issue) => issue.number));
	const waiting = [];
	let next = null;
	for (const issue of [...openIssues].sort((a, b) => a.number - b.number)) {
		if (issue.author.login !== owner) continue;
		const labels = labelNames(issue);
		const wait = (reason) => waiting.push({ number: issue.number, title: issue.title, reason });
		const excluded = labels.find((label) => NOT_FOR_THE_LOOP.includes(label));
		if (excluded) {
			if (excluded !== 'epic') wait(excluded);
			continue;
		}
		if (!labels.includes('ready')) {
			wait('not labelled ready');
			continue;
		}
		const needs = dependencies(issue.body);
		if (needs === null) {
			wait('its "Depends on" section is missing or unclear');
			continue;
		}
		const unmet = needs.filter((number) => open.has(number));
		if (unmet.length > 0) wait(`waits for ${unmet.map((number) => `#${number}`).join(', ')}`);
		else next ??= issue;
	}
	return { next, waiting };
}

/** What the owner wrote after a moment in time. Everyone else is left out. */
export function ownerTextSince(items, owner, since) {
	return items.filter((item) => item.login === owner && item.at > since && item.text.trim() !== '').map((item) => item.text);
}

/** 'success', 'pending' or 'failure' for the required check. Skipped and missing are never a success. */
export function verifyResult(checks) {
	const runs = checks.filter((check) => check.name === 'verify');
	if (runs.length === 0) return 'pending';
	if (runs.some((run) => run.status !== 'COMPLETED')) return 'pending';
	return runs.every((run) => run.conclusion === 'SUCCESS') ? 'success' : 'failure';
}

const GENERATED = [/^package-lock\.json$/, /^worker-configuration\.d\.ts$/];

/** Added plus removed lines in `git diff --numstat` output, without generated and binary files. */
export function changedLines(numstat) {
	let total = 0;
	for (const line of numstat.split('\n')) {
		const [added, removed, file] = line.split('\t');
		if (!file || added === '-' || GENERATED.some((pattern) => pattern.test(file))) continue;
		total += Number(added) + Number(removed);
	}
	return total;
}
