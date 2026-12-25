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
