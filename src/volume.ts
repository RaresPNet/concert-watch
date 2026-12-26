// How loud a band starts, and what a volume means for how often it is checked.

const SAVED_WEIGHT = 0.9;
const LISTENING_WEIGHT = 0.6;

/** An artist added by name has no listening to go by. */
export const ADDED_VOLUME = 50;

/** 20 to 100. A rank is a place in Spotify's top 100 lists, or null when not in that list. */
export function startingVolume(savedSongs: number, yearRank: number | null, halfRank: number | null): number {
	const saved = Math.min(1, Math.log(1 + savedSongs) / Math.log(31));
	const place = (rank: number | null) => (rank ? 1 - (rank - 1) / 100 : 0);
	const listening = 0.6 * place(yearRank) + 0.4 * place(halfRank);
	return Math.round(20 + 80 * (1 - (1 - SAVED_WEIGHT * saved) * (1 - LISTENING_WEIGHT * listening)));
}

export function daysBetweenChecks(volume: number, master = 100): number {
	return Math.round(90 ** (1 - (volume / 100) * (master / 100)));
}

export const MUTED_TEXT = 'Muted: not checked';

const every = (days: number) => (days === 1 ? 'every day' : `every ${days} days`);

export function checkedText(volume: number): string {
	return `Checked ${every(daysBetweenChecks(volume))}`;
}

/** The other person who watches the band and did not mute it, so that their volume counts. */
export type Theirs = { name: string; volume: number };

/** The popup of a slider: how often the band is checked, at the louder volume of those who did not mute it. */
export function popupText(volume: number, muted: boolean, theirs?: Theirs): string {
	if (muted) return theirs ? `Muted for you, still checked ${every(daysBetweenChecks(theirs.volume))}` : MUTED_TEXT;
	const days = theirs && daysBetweenChecks(Math.max(volume, theirs.volume));
	if (theirs && days! < daysBetweenChecks(volume)) return `${theirs.name} has this louder, so it is checked ${every(days!)}`;
	return checkedText(volume);
}
