import { readdirSync, readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';

/** A local, empty D1 with every migration applied, as the live one gets them. */
export async function testDatabase(): Promise<{ DB: Env['DB']; dispose: () => Promise<void> }> {
	const platform = await getPlatformProxy<Env>({ persist: false });
	for (const file of readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort()) {
		const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/^--.*$/gm, '');
		for (const statement of sql.split(';').filter((part) => part.trim())) await platform.env.DB.prepare(statement).run();
	}
	return { DB: platform.env.DB, dispose: platform.dispose };
}
