// The agent loop's view of GitHub. It shows only text written by the repository owner.
//
//   node scripts/queue.mjs next          the next issue to build, or NONE and the reasons
//   node scripts/queue.mjs show <issue>  an issue and the owner's comments
//   node scripts/queue.mjs ci <pr>       wait for the check called verify; exit 0 only on success
//   node scripts/queue.mjs wait <pr>     wait until the PR is merged, closed or commented on by the owner
//   node scripts/queue.mjs size [ref]    changed lines compared with main, without generated files
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { changedLines, ownerTextSince, pickNext, verifyResult } from './queue-rules.mjs';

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

function next(owner) {
	const issues = gh('issue', 'list', '--state', 'open', '--limit', '500', '--json', 'number,title,author,labels,body');
	const { next: issue, waiting } = pickNext(issues, owner);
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

async function wait(owner, repository, number) {
	const since = new Date().toISOString();
	const message = await poll(120, () => {
		const pr = gh('pr', 'view', number, '--json', 'state,comments,reviews');
		if (pr.state !== 'OPEN') return `PR ${number} is ${pr.state}`;
		const inline = gh('api', `repos/${repository}/pulls/${number}/comments?per_page=100&sort=created&direction=desc`);
		const text = ownerTextSince(
			[
				...pr.comments.map((item) => ({ login: item.author?.login, at: item.createdAt, text: item.body })),
				...pr.reviews.map((item) => ({ login: item.author?.login, at: item.submittedAt, text: item.body })),
				...inline.map((item) => ({ login: item.user?.login, at: item.created_at, text: `${item.path}:${item.line}: ${item.body}` })),
			],
			owner,
			since,
		);
		return text.length > 0 ? `The owner commented on PR ${number}:\n${text.join('\n---\n')}` : undefined;
	});
	console.log(message);
}

const [command, argument] = process.argv.slice(2);
if (command === 'size') {
	console.log(`${changedLines(run('git', ['diff', '--numstat', `origin/main...${argument ?? 'HEAD'}`]))} changed lines`);
} else if (['next', 'show', 'ci', 'wait'].includes(command)) {
	const { nameWithOwner, owner } = gh('repo', 'view', '--json', 'nameWithOwner,owner');
	if (command === 'next') next(owner.login);
	if (command === 'show') show(owner.login, issueOrPrNumber(argument));
	if (command === 'ci') await ci(issueOrPrNumber(argument));
	if (command === 'wait') await wait(owner.login, nameWithOwner, issueOrPrNumber(argument));
} else {
	console.error('Use: next, show <issue>, ci <pr>, wait <pr>, size [ref]');
	process.exitCode = 2;
}
