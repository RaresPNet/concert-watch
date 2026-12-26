import { readdirSync, readFileSync } from 'node:fs';
import { Agent, request } from 'node:http';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';

// The database is the real local D1, inside workerd. Each call to it is one request to the Worker
// below. `getPlatformProxy` of wrangler makes three (`prepare`, `bind`, then the query), and on
// Windows each takes about 15 ms.
const WORKER = `export default {
	async fetch(request, env) {
		// JSON has no \`undefined\`, and D1 must see it to refuse it.
		const { method, args, statements, one } = JSON.parse(await request.text(), (_, value) => (value?.$undefined ? undefined : value));
		try {
			const made = statements.map(([sql, values]) => (values ? env.DB.prepare(sql).bind(...values) : env.DB.prepare(sql)));
			// In a list, so that an \`undefined\` answer is still JSON.
			return Response.json([one ? await made[0][method](...args) : await env.DB[method](made)]);
		} catch (error) {
			return Response.json({ error: error.message });
		}
	},
};`;

type Statement = { sql: string; values?: unknown[] };

// Connections are reused: a new one for every call runs Windows out of ports. An idle one is dropped
// after 3 seconds, before workerd closes it.
const agent = new Agent({ keepAlive: true, timeout: 3000 });

/** Sends one request to the Worker. Not with `fetch`, which the tests replace. */
const send = (url: string, body: string) =>
	new Promise<string>((resolve, reject) => {
		const sent = request(url, { method: 'POST', agent }, (response) => {
			let text = '';
			response.setEncoding('utf8');
			response.on('data', (part: string) => (text += part));
			response.on('end', () => resolve(text));
			response.on('error', reject);
		});
		sent.on('error', reject);
		sent.end(body);
	});

/** The parts of `D1Database` that the app uses. */
function client(url: string): Env['DB'] {
	const ask = async (method: string, args: unknown[], statements: Statement[], one: boolean) => {
		// JSON would send a `Date` as text and a function as null. D1 refuses such values, so this does too.
		// `undefined` is let through: D1 itself refuses it.
		const sendable = (value: unknown) =>
			value === null || ['undefined', 'string', 'boolean'].includes(typeof value) || Number.isFinite(value);
		if (!statements.every(({ values = [] }) => values.every(sendable))) throw new Error('the test database cannot bind this value');
		const body = JSON.stringify(
			{ method, args, one, statements: statements.map(({ sql, values }) => [sql, values]) },
			(_, value: unknown) => (value === undefined ? { $undefined: true } : value),
		);
		const answer = JSON.parse(await send(url, body)) as [unknown] | { error: string };
		if ('error' in answer) throw new Error(answer.error);
		return answer[0];
	};
	const statement = (sql: string, values?: unknown[]) => {
		const own: Statement & Record<string, unknown> = { sql, values, bind: (...next: unknown[]) => statement(sql, next) };
		for (const method of ['first', 'all', 'run', 'raw']) own[method] = (...args: unknown[]) => ask(method, args, [own], true);
		return own;
	};
	return {
		prepare: (sql: string) => statement(sql),
		batch: (statements: Statement[]) => ask('batch', [], statements, false),
	} as unknown as Env['DB'];
}

/**
 * A local, empty D1 with every migration applied, as the live one gets them. With `before`, only
 * those up to that file are applied, and `migrate` applies the rest.
 */
export async function testDatabase(before = '~'): Promise<{ DB: Env['DB']; migrate: (until?: string) => Promise<void>; dispose: () => Promise<void> }> {
	const miniflare = new Miniflare(
		convertV4MiniflareOptions({
			modules: true,
			script: WORKER,
			compatibilityDate: unstable_readConfig({ config: 'wrangler.jsonc' }).compatibility_date,
			d1Databases: ['DB'],
		}),
	);
	const DB = client((await miniflare.ready).href);
	const files = readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort();
	const apply = async (wanted: string[]) => {
		for (const file of wanted) {
			const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/^--.*$/gm, '');
			for (const statement of sql.split(';').filter((part) => part.trim())) await DB.prepare(statement).run();
		}
	};
	await apply(files.filter((file) => file < before));
	return { DB, migrate: (until = '~') => apply(files.filter((file) => file >= before && file < until)), dispose: () => miniflare.dispose() };
}
