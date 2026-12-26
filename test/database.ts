import { readdirSync, readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';

/**
 * A local, empty D1 with every migration applied, as the live one gets them. With `before`, only
 * those up to that file are applied, and `migrate` applies the rest.
 */
export async function testDatabase(before = '~'): Promise<{ DB: Env['DB']; migrate: () => Promise<void>; dispose: () => Promise<void> }> {
	const platform = await getPlatformProxy<Env>({ persist: false });
	const files = readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort();
	const apply = async (wanted: string[]) => {
		for (const file of wanted) {
			const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/^--.*$/gm, '');
			for (const statement of sql.split(';').filter((part) => part.trim())) await platform.env.DB.prepare(statement).run();
		}
	};
	await apply(files.filter((file) => file < before));
	return { DB: platform.env.DB, migrate: () => apply(files.filter((file) => file >= before)), dispose: platform.dispose };
}
