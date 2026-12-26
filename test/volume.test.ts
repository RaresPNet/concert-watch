import { describe, expect, it } from 'vitest';
import { checkedText, daysBetweenChecks, startingVolume } from '../src/volume';

describe('the starting volume', () => {
	// The table in the design. A rank stands for both lists.
	it.each([
		[30, 1, 1, 97],
		[30, null, null, 92],
		[10, 50, 50, 79],
		[0, 1, 1, 68],
		[5, null, null, 58],
		[0, null, null, 20],
	])('is, with %i saved songs and ranks %s and %s, %i', (saved, year, half, volume) => {
		expect(startingVolume(saved, year, half)).toBe(volume);
	});

	it('counts more than 30 saved songs as 30', () => {
		expect(startingVolume(400, null, null)).toBe(92);
	});

	it('weighs the last year more than the last six months', () => {
		expect(startingVolume(0, 1, null)).toBe(49);
		expect(startingVolume(0, null, 1)).toBe(39);
	});
});

describe('how often a band is checked', () => {
	it.each([
		[100, 1, 9],
		[75, 3, 17],
		[50, 9, 29],
		[25, 29, 51],
		[0, 90, 90],
	])('at volume %i is every %i days, and every %i with the master at 50', (volume, days, halved) => {
		expect(daysBetweenChecks(volume)).toBe(days);
		expect(daysBetweenChecks(volume, 50)).toBe(halved);
	});

	it('is said in words', () => {
		expect(checkedText(100)).toBe('Checked every day');
		expect(checkedText(50)).toBe('Checked every 9 days');
		expect(checkedText(0)).toBe('Checked every 90 days');
	});
});
