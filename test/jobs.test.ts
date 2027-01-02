import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { JOB_MS } from '../src/jobs';
import { testDatabase } from './database';

// Invented keys, and a faked trigger: nothing here reaches Claude.
const KEY = 'invented-connector-key';
const TRIGGER = 'https://trigger.example.com/fire';
const MCP = `https://app.example.workers.dev/mcp/${KEY}`;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let env: Env;
let dispose: () => Promise<void>;
let now: number;
let fired: { url: string; init: RequestInit }[];
let triggerStatus: number;

beforeAll(async () => {
	const database = await testDatabase();
	env = {
		DB: database.DB,
		MCP_AUTH_TOKEN: KEY,
		CLAUDE_TASK_URL: TRIGGER,
		CLAUDE_TASK_TOKEN: 'invented-task-token',
	} as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	now = 1_800_000_000_000;
	fired = [];
	triggerStatus = 200;
	await env.DB.prepare('DELETE FROM jobs').run();
	vi.spyOn(Date, 'now').mockImplementation(() => now);
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		fired.push({ url, init });
		if (!triggerStatus) throw new Error('no network');
		return new Response('{}', { status: triggerStatus });
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function addJob(word = 'banana') {
	const input = JSON.stringify({ word });
	return (await env.DB.prepare("INSERT INTO jobs (type, input) VALUES ('test', ?) RETURNING id").bind(input).first<number>('id'))!;
}

const jobRow = (id: number) => env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first<Record<string, unknown>>();
const tick = () => app.scheduled({} as ScheduledController, env);

const post = (address: string, message: object, on = env) =>
	app.fetch(
		new Request(address, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }),
		}),
		on,
	);

/** One MCP request as a client without a session sends it, and the result it gets. */
async function ask(method: string, params: object = {}) {
	const response = await post(MCP, { method, params });
	expect(response.status).toBe(200);
	const text = await response.text();
	const json = text.startsWith('{') ? text : text.match(/^data: (.*)$/m)![1];
	return JSON.parse(json).result;
}

async function call(name: string, args: object = {}) {
	const result = await ask('tools/call', { name, arguments: args });
	return { refused: result.isError === true, text: result.content[0].text as string };
}

const nextJob = async () => JSON.parse((await call('next_job')).text).job;
const finishJob = (job_id: number, result: object) => call('finish_job', { job_id, result });

describe('the connector', () => {
	it('greets a client and offers next_job, finish_job and read_page', async () => {
		const greeting = await ask('initialize', {
			protocolVersion: '2025-06-18',
			capabilities: {},
			clientInfo: { name: 'test', version: '1' },
		});
		expect(greeting.serverInfo.name).toBe('concert-watch');
		const { tools } = await ask('tools/list');
		expect(tools.map((tool: { name: string }) => tool.name)).toEqual(['next_job', 'finish_job', 'read_page']);
	});

	it.each([
		'https://app.example.workers.dev/mcp/wrong-key',
		`https://app.example.workers.dev/mcp/${KEY}x`,
		`https://app.example.workers.dev/mcp/${KEY}/`,
		'https://app.example.workers.dev/mcp/',
		`https://app.example.workers.dev/concerts/mcp/${KEY}`,
		`https://raresp.net/mcp/${KEY}`,
		`https://example.com/mcp/${KEY}`,
		`http://app.example.workers.dev/mcp/${KEY}`,
	])('refuses %s', async (address) => {
		await addJob();
		const response = await post(address, { method: 'tools/call', params: { name: 'next_job', arguments: {} } });
		expect(response.status).toBe(404);
		expect(await env.DB.prepare('SELECT max(attempts) AS taken FROM jobs').first('taken')).toBe(0);
	});

	it('refuses every key while none is stored', async () => {
		for (const MCP_AUTH_TOKEN of [undefined, '']) {
			const on = { ...env, MCP_AUTH_TOKEN } as Env;
			const address = 'https://app.example.workers.dev/mcp/';
			for (const path of ['', 'undefined']) expect((await post(address + path, { method: 'tools/list' }, on)).status).toBe(404);
		}
	});

	it('logs nothing, so that the key in the address reaches no log', async () => {
		const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
		const id = await addJob();
		await ask('tools/list');
		await nextJob();
		await finishJob(id, { word: 'wrong' });
		await finishJob(id, { word: 'banana' });
		await post(MCP, { method: 'nonsense' });
		await app.fetch(new Request(MCP, { method: 'POST', body: 'not json' }), env);
		await post(MCP, { method: 'tools/call', params: { name: 'next_job', arguments: {} } }, { ...env, DB: undefined } as unknown as Env);
		for (const log of logs) expect(log).not.toHaveBeenCalled();
	});
});

describe('a job', () => {
	it('is handed out once, with instructions and the result format', async () => {
		const id = await addJob();
		const job = await nextJob();
		expect(job).toMatchObject({ job_id: id, type: 'test', input: { word: 'banana' } });
		expect(job.instructions).toMatch(/word/);
		expect(job.result_format).toMatchObject({ type: 'object', required: ['word'] });
		expect(await nextJob()).toBeNull();
	});

	it('is finished with a result that passes the check, once', async () => {
		const id = await addJob();
		await nextJob();
		expect(await finishJob(id, { word: 'banana' })).toMatchObject({ refused: false });
		expect(await jobRow(id)).toMatchObject({ result: '{"word":"banana"}', finished_at: now });
		expect(await finishJob(id, { word: 'banana' })).toMatchObject({ refused: true });
		now += DAY;
		expect(await nextJob()).toBeNull();
	});

	it.each([{}, { word: 7 }, { word: 'apple' }, { word: 'banana', confirmed: true }])(
		'does not save the result %j',
		async (result) => {
			const id = await addJob();
			await nextJob();
			expect(await finishJob(id, result)).toMatchObject({ refused: true });
			expect(await jobRow(id)).toMatchObject({ result: null, finished_at: null });
		},
	);

	it('takes no result before it is handed out or after it times out', async () => {
		const id = await addJob();
		expect(await finishJob(id, { word: 'banana' })).toMatchObject({ refused: true });
		await nextJob();
		now += JOB_MS;
		expect(await finishJob(id, { word: 'banana' })).toMatchObject({ refused: true });
		expect(await jobRow(id)).toMatchObject({ result: null });
	});

	it('times out and is retried at most twice', async () => {
		const id = await addJob();
		for (let attempt = 1; attempt <= 3; attempt++) {
			expect(await nextJob()).toMatchObject({ job_id: id });
			now += JOB_MS - 1;
			expect(await nextJob()).toBeNull();
			now += 1;
		}
		expect(await nextJob()).toBeNull();
		await tick();
		expect(fired).toEqual([]);
	});

	it('is handed out oldest first', async () => {
		const first = await addJob('one');
		const second = await addJob('two');
		expect((await nextJob()).job_id).toBe(first);
		expect((await nextJob()).job_id).toBe(second);
	});

	/** A job of a kind the app does not know, such as one added by hand with a typo. */
	const addUnknown = async () =>
		(await env.DB.prepare("INSERT INTO jobs (type, input) VALUES ('tset', '{}') RETURNING id").first<number>('id'))!;

	it('passes over an unknown kind, which uses up no try, and hands out the next', async () => {
		const unknown = await addUnknown();
		const next = await addJob();
		expect((await nextJob()).job_id).toBe(next);
		expect(await nextJob()).toBeNull();
		expect(await jobRow(unknown)).toMatchObject({ attempts: 0, taken_at: null });
	});

	it('does not start Claude for an unknown kind', async () => {
		await addUnknown();
		await tick();
		expect(fired).toEqual([]);
	});
});

describe('starting Claude', () => {
	it('does nothing while no job is waiting', async () => {
		await tick();
		expect(fired).toEqual([]);
	});

	it('sends one start for all waiting jobs, with no job data', async () => {
		const id = await addJob();
		await addJob();
		await tick();
		now += MINUTE;
		await tick();
		expect(fired).toHaveLength(1);
		expect(fired[0].url).toBe(TRIGGER);
		expect(fired[0].init).toEqual({
			method: 'POST',
			headers: {
				authorization: 'Bearer invented-task-token',
				'anthropic-version': '2023-06-01',
				'anthropic-beta': 'experimental-cc-routine-2026-04-01',
			},
		});
		expect(await jobRow(id)).toMatchObject({ fired_at: now - MINUTE, start_status: 200 });
	});

	it('records when the job was taken, so that the start time can be read', async () => {
		const id = await addJob();
		await tick();
		now += 42_000;
		await nextJob();
		const seconds = 'SELECT (taken_at - fired_at) / 1000.0 AS seconds FROM jobs WHERE id = ?';
		expect(await env.DB.prepare(seconds).bind(id).first('seconds')).toBe(42);
	});

	it('starts again for a new job, and for one that timed out', async () => {
		await addJob('one');
		await tick();
		await addJob('two');
		await tick();
		expect(fired).toHaveLength(2);
		await nextJob();
		await nextJob();
		now += JOB_MS;
		await tick();
		await tick();
		expect(fired).toHaveLength(3);
	});

	it.each([429, 0])('tries a failed start (status %i) again a day later, not sooner', async (status) => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		triggerStatus = status;
		const id = await addJob();
		await tick();
		expect(await jobRow(id)).toMatchObject({ start_status: status });
		now += DAY - 1;
		await tick();
		expect(fired).toHaveLength(1);
		now += 1;
		await tick();
		expect(fired).toHaveLength(2);
		expect(console.log).toHaveBeenCalledWith(`Starting Claude failed with status ${status}`);
	});

	/** Claude takes and finishes this many jobs, as one run does. */
	async function run(jobs: number) {
		for (let done = 0; done < jobs; done++) {
			now += 10_000;
			const job = await nextJob();
			await finishJob(job.job_id, { word: job.input.word });
		}
	}

	it('starts again soon for the jobs that a run of 20 left over', async () => {
		for (let job = 0; job < 45; job++) await addJob();
		await tick();
		for (const left of [25, 5]) {
			await run(20);
			await tick();
			now += 2 * MINUTE - 1;
			await tick();
			expect(fired).toHaveLength(left === 25 ? 1 : 2);
			now += 1;
			await tick();
			await tick();
			expect(fired).toHaveLength(left === 25 ? 2 : 3);
		}
	}, 60_000);

	it('does not start again while a job is being worked on', async () => {
		await addJob();
		await addJob();
		await tick();
		now += 1000;
		await nextJob();
		now += 10 * MINUTE;
		await tick();
		expect(fired).toHaveLength(1);
	});

	it('does not start over and over when a new start takes nothing', async () => {
		await addJob();
		await addJob();
		await tick();
		await run(1);
		for (let minute = 0; minute < 30; minute++) {
			now += MINUTE;
			await tick();
		}
		expect(fired).toHaveLength(2);
	});

	it('leaves the jobs alone while the task is not set up', async () => {
		const id = await addJob();
		await app.scheduled({} as ScheduledController, { ...env, CLAUDE_TASK_URL: '' });
		expect(fired).toEqual([]);
		expect(await jobRow(id)).toMatchObject({ fired_at: null });
	});
});
