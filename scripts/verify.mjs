// The one verify command. Agents, people and CI all run this: npm run verify
// Every step runs, even after a failure, so that one run shows every problem.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The repository root, spelled as Windows stores it. Vitest fails every test when the drive letter is lowercase.
const root = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));

const STEPS = {
	lint: ['eslint . --max-warnings 0'],
	types: ['wrangler types', 'tsc --noEmit'],
	tests: ['vitest run'],
	build: ['wrangler deploy --dry-run --outdir dist'],
};

const args = process.argv.slice(2);
const only = args[0] === '--only' ? args[1] : undefined;
if (args.length > 0 && !(only in STEPS)) {
	console.error(`Use: npm run verify [-- --only ${Object.keys(STEPS).join('|')}]`);
	process.exit(2);
}

const rows = [];
for (const [name, commands] of Object.entries(STEPS)) {
	if (only && name !== only) {
		rows.push([name, 'NOT RUN', '']);
		continue;
	}
	const start = Date.now();
	const passed = commands.every((command) => {
		console.log(`\n> ${command}`);
		return spawnSync(`npx --no-install ${command}`, { cwd: root, shell: true, stdio: 'inherit' }).status === 0;
	});
	rows.push([name, passed ? 'passed' : 'FAILED', `${((Date.now() - start) / 1000).toFixed(1)} s`]);
}

console.log('\n| Step | Result | Time |\n|---|---|---|');
for (const row of rows) console.log(`| ${row.join(' | ')} |`);
const failed = rows.some(([, result]) => result === 'FAILED');
if (only) console.log('\nPartial run. It does not count as verified.');
else console.log(failed ? '\nVerify FAILED.' : '\nVerify passed.');
process.exit(failed ? 1 : 0);
