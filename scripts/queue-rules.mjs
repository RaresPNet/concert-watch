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

/**
 * The issues that wait in a night's stack: those that a PR's first lines close or refer to. Only an open PR
 * of the owner's, from this repository and ready for review, counts.
 */
export function stackedIssues(prs, owner) {
	const issues = new Set();
	const ignored = [];
	for (const pr of prs) {
		let reason;
		if (pr.author?.login !== owner || pr.isCrossRepository) reason = "not the owner's branch";
		else if (pr.state !== 'OPEN') reason = pr.state.toLowerCase();
		else if (pr.isDraft) reason = 'a draft';
		else if (!pr.headRefName.startsWith('issue-') || pr.baseRefName !== 'main') reason = 'not an issue branch that goes to main';
		if (reason) {
			ignored.push({ number: pr.number, reason });
			continue;
		}
		const top = pr.body.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').split(/^## /m)[0];
		for (const match of top.matchAll(/^(?:Closes|Refs) #(\d+)/gm)) issues.add(Number(match[1]));
	}
	return { issues, ignored };
}

/**
 * The lowest-numbered approved issue that can start now, and why the others cannot. At night `stacked` holds
 * the issues in the stack: a dependency on one of them is met.
 */
export function pickNext(openIssues, owner, stacked = new Set()) {
	const open = new Set(openIssues.map((issue) => issue.number));
	const waiting = [];
	let next = null;
	for (const issue of [...openIssues].sort((a, b) => a.number - b.number)) {
		if (issue.author.login !== owner || stacked.has(issue.number)) continue;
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
		const unmet = needs.filter((number) => open.has(number) && !stacked.has(number));
		if (unmet.length > 0) wait(`waits for ${unmet.map((number) => `#${number}`).join(', ')}`);
		else next ??= issue;
	}
	return { next, waiting };
}

/** What the owner wrote after a moment in time. Everyone else is left out. */
export function ownerTextSince(items, owner, since) {
	return items.filter((item) => item.login === owner && item.at > since && item.text.trim() !== '').map((item) => item.text);
}

/** What ends a wait: each PR that was merged, closed or commented on by the owner. Undefined while there is none. */
export function waitNews(prs, owner, since) {
	const news = [];
	for (const { number, state, items } of prs) {
		const text = ownerTextSince(items, owner, since);
		if (state !== 'OPEN') news.push(`PR ${number} is ${state}`);
		else if (text.length > 0) news.push(`The owner commented on PR ${number}:\n${text.join('\n---\n')}`);
	}
	return news.length > 0 ? news.join('\n\n') : undefined;
}

/** `[--since <time>] <pr>...`, with the time as `date -u +%Y-%m-%dT%H:%M:%SZ` prints it. */
export function waitArguments(args) {
	const since = args[0] === '--since' ? args[1] : undefined;
	const numbers = args[0] === '--since' ? args.slice(2) : args;
	const badTime = args[0] === '--since' && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(since ?? '');
	if (badTime || numbers.length === 0 || !numbers.every((number) => /^\d+$/.test(number))) {
		throw new Error('Use: wait [--since <time like 2027-01-02T22:00:00Z>] <pr>...');
	}
	return { since, numbers };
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
