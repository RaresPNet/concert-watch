import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Vitest runs from the repository root.
const read = (path: string) => readFileSync(path, 'utf8');

it('keeps AGENTS.md under 150 lines and imported by CLAUDE.md', () => {
	expect(read('AGENTS.md').split('\n').length).toBeLessThan(150);
	expect(read('CLAUDE.md').trim()).toBe('@AGENTS.md');
});

describe('workflows', () => {
	const files = readdirSync('.github/workflows');

	it.each(files)('%s gives nothing away to PRs from forks', (file) => {
		const text = read(`.github/workflows/${file}`);
		expect(text).not.toMatch(/pull_request_target|workflow_run|secrets\s*[.:[]|self-hosted/);
		expect(text).toMatch(/^permissions:\n {2}contents: read$/m);
	});

	it('never skips the required check', () => {
		const text = read('.github/workflows/verify.yml');
		expect(text).not.toMatch(/^\s*-?\s*(if|paths|paths-ignore|continue-on-error):/m);
		expect(text).toMatch(/^ {4}name: verify$/m);
	});
});

it('forbids the loop from merging, force-pushing, pushing to main and skipping hooks', () => {
	const { deny } = JSON.parse(read('.claude/agent-loop/settings.json')).permissions;
	for (const rule of ['Bash(*gh pr merge*)', 'Bash(*git*push*--force*)', 'Bash(*git*push* main)', 'Bash(*--no-verify*)']) {
		expect(deny).toContain(rule);
	}
});

it('serves the app on its route and keeps the workers.dev address on', () => {
	const config = read('wrangler.jsonc');
	// Adding a route switches workers.dev off unless this says otherwise.
	expect(config).toMatch(/"workers_dev": true/);
	expect(config).toContain('{ "pattern": "raresp.net/concerts*", "zone_name": "raresp.net" }');
});

it('numbers every database migration, each number once', () => {
	const numbers = readdirSync('migrations')
		.filter((file) => file.endsWith('.sql'))
		.map((file) => file.match(/^(\d{4})_[a-z0-9_]+\.sql$/)?.[1]);
	expect(numbers).not.toContain(undefined);
	expect(new Set(numbers).size).toBe(numbers.length);
});

it('keeps request addresses, which hold the connector\'s key, out of the stored logs', () => {
	const config = read('wrangler.jsonc');
	expect(config).toMatch(/"invocation_logs": false/);
	expect(config).not.toMatch(/"traces"/);
});

it('looks for waiting jobs every minute', () => {
	expect(read('wrangler.jsonc')).toContain('"crons": ["* * * * *"]');
});
