// The agent loop's view of GitHub. It shows only text written by the repository owner.
//
//   node scripts/queue.mjs next          the next issue to build, or NONE and the reasons
//   node scripts/queue.mjs next --night [pr...]
//                                        the same, with the issues of these open PRs counted as done
//   node scripts/queue.mjs show <issue>  an issue and the owner's comments
//   node scripts/queue.mjs ci <pr>       wait for the check called verify; exit 0 only on success
//   node scripts/queue.mjs wait [--since <time>] <pr>...
//                                        wait until one of the PRs is merged, closed or commented on by the owner
//   node scripts/queue.mjs size [ref] [base]
//                                        changed lines since the ref left main (or base), without generated files
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { changedLines, pickNext, stackedIssues, verifyResult, waitArguments, waitNews } from './queue-rules.mjs';

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
const gh = (...args) => JSON.parse(run('gh', args));

function issueOrPrNumber(value) {
	if (!/^\d+$/.test(value ?? '')) throw new Error('Give an issue or PR number.');
	return value;
}

/** Runs a check again and again. A network failure is retried, but not forever. */
async function poll(seconds, check) {
	let failures = 0;
	for (;;) {
		try {
			const result = check();
			failures = 0;
			if (result !== undefined) return result;
		} catch (error) {
			failures += 1;
			if (failures >= 10) throw error;
		}
		await sleep(seconds * 1000);
	}
}

/** The issues of the PRs named for a night's stack. */
function stack(owner, numbers) {
	const fields = 'number,author,state,isDraft,isCrossRepository,headRefName,baseRefName,body';
	const prs = numbers.map((number) => gh('pr', 'view', issueOrPrNumber(number), '--json', fields));
	const { issues, ignored } = stackedIssues(prs, owner);
	for (const pr of ignored) console.log(`PR ${pr.number} does not count: ${pr.reason}`);
	return issues;
}

function next(owner, stacked) {
	const issues = gh('issue', 'list', '--state', 'open', '--limit', '500', '--json', 'number,title,author,labels,body');
	const { next: issue, waiting } = pickNext(issues, owner, stacked);
	console.log(issue ? `NEXT #${issue.number} ${issue.title}` : 'NONE');
	for (const item of waiting) console.log(`  #${item.number} ${item.title}: ${item.reason}`);
}

function show(owner, number) {
	const issue = gh('issue', 'view', number, '--json', 'number,title,author,state,labels,body,comments');
	if (issue.author.login !== owner) throw new Error(`#${number} was not created by the owner. Leave it alone.`);
	console.log(`#${issue.number} ${issue.title} [${issue.state}] ${issue.labels.map((label) => label.name).join(', ')}\n\n${issue.body}`);
	for (const comment of issue.comments) {
		if (comment.author?.login === owner) console.log(`\n--- comment, ${comment.createdAt}\n${comment.body}`);
	}
}

async function ci(number) {
	const deadline = Date.now() + 20 * 60 * 1000;
	const result = await poll(15, () => {
		const state = verifyResult(gh('pr', 'view', number, '--json', 'statusCheckRollup').statusCheckRollup);
		if (state !== 'pending') return state;
		return Date.now() > deadline ? 'failure (no result after 20 minutes)' : undefined;
	});
	console.log(`verify: ${result}`);
	if (result !== 'success') process.exitCode = 1;
}

/** A PR as `waitNews` reads it. */
function waitedFor(repository, number) {
	const pr = gh('pr', 'view', number, '--json', 'state,comments,reviews');
	if (pr.state !== 'OPEN') return { number, state: pr.state, items: [] };
	const inline = gh('api', `repos/${repository}/pulls/${number}/comments?per_page=100&sort=created&direction=desc`);
	const items = [
		...pr.comments.map((item) => ({ login: item.author?.login, at: item.createdAt, text: item.body })),
		...pr.reviews.map((item) => ({ login: item.author?.login, at: item.submittedAt, text: item.body })),
		...inline.map((item) => ({ login: item.user?.login, at: item.created_at, text: `${item.path}:${item.line}: ${item.body}` })),
	];
	return { number, state: pr.state, items };
}

async function wait(owner, repository, args) {
	const { since = new Date().toISOString(), numbers } = waitArguments(args);
	const message = await poll(120, () => waitNews(numbers.map((number) => waitedFor(repository, number)), owner, since));
	console.log(message);
}

const [command, ...args] = process.argv.slice(2);
const [argument] = args;
if (command === 'size') {
	const range = `${args[1] ?? 'origin/main'}...${argument ?? 'HEAD'}`;
	console.log(`${changedLines(run('git', ['diff', '--numstat', range]))} changed lines`);
} else if (['next', 'show', 'ci', 'wait'].includes(command)) {
	const { nameWithOwner, owner } = gh('repo', 'view', '--json', 'nameWithOwner,owner');
	if (command === 'next') next(owner.login, argument === '--night' ? stack(owner.login, args.slice(1)) : undefined);
	if (command === 'show') show(owner.login, issueOrPrNumber(argument));
	if (command === 'ci') await ci(issueOrPrNumber(argument));
	if (command === 'wait') await wait(owner.login, nameWithOwner, args);
} else {
	console.error('Use: next [--night [pr...]], show <issue>, ci <pr>, wait [--since <time>] <pr>..., size [ref] [base]');
	process.exitCode = 2;
}
