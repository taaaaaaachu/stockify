import { describe, it, expect } from 'vitest';
import {
	clampWindow,
	clipTrajectory,
	MIN_WINDOW_MS,
	panWindow,
	presetWindow,
	PRESET_WIDTH,
	trajectoryBounds,
	zoomWindow,
	type ChartWindow
} from './chartWindow';
import { MS_PER_DAY, type TrajectoryPoint } from './estimate';

const T0 = Date.UTC(2026, 0, 1);
const day = (n: number) => T0 + n * MS_PER_DAY;
const bounds: ChartWindow = { start: day(0), end: day(60) };

describe('trajectoryBounds', () => {
	it('先頭と末尾の時刻を返す', () => {
		expect(
			trajectoryBounds([
				{ t: day(1), remaining: 10 },
				{ t: day(5), remaining: 0 }
			])
		).toEqual({ start: day(1), end: day(5) });
	});
	it('空なら null', () => {
		expect(trajectoryBounds([])).toBeNull();
	});
});

describe('clampWindow', () => {
	it('内側ならそのまま', () => {
		const w = { start: day(10), end: day(20) };
		expect(clampWindow(w, bounds)).toEqual(w);
	});
	it('左へはみ出したら幅を保って右へ寄せる', () => {
		expect(clampWindow({ start: day(-5), end: day(5) }, bounds)).toEqual({
			start: day(0),
			end: day(10)
		});
	});
	it('右へはみ出したら幅を保って左へ寄せる', () => {
		expect(clampWindow({ start: day(55), end: day(65) }, bounds)).toEqual({
			start: day(50),
			end: day(60)
		});
	});
	it('bounds より広ければ bounds になる', () => {
		expect(clampWindow({ start: day(-10), end: day(100) }, bounds)).toEqual(bounds);
	});
});

describe('presetWindow', () => {
	it('all は軌跡全体', () => {
		expect(presetWindow('all', bounds)).toEqual(bounds);
	});
	it.each(['1h', '1d', '1w', '1m'] as const)('%s は末尾に右端を揃えた幅になる', (p) => {
		const w = presetWindow(p, bounds);
		expect(w.end).toBe(bounds.end);
		expect(w.end - w.start).toBe(PRESET_WIDTH[p]);
	});
	it('軌跡がプリセットより短ければ全体に収まる', () => {
		const short = { start: day(0), end: day(3) };
		expect(presetWindow('1w', short)).toEqual(short);
	});
});

describe('zoomWindow', () => {
	const win = { start: day(10), end: day(30) };

	it('アンカーの相対位置を保って拡大する', () => {
		const anchor = day(15); // 左から 25%
		const z = zoomWindow(win, 0.5, anchor, bounds);
		expect(z.end - z.start).toBe(10 * MS_PER_DAY);
		expect((anchor - z.start) / (z.end - z.start)).toBeCloseTo(0.25);
	});
	it('縮小は bounds の幅で止まる', () => {
		expect(zoomWindow(win, 100, day(20), bounds)).toEqual(bounds);
	});
	it('拡大は最小幅で止まる', () => {
		const z = zoomWindow(win, 1e-9, day(20), bounds);
		expect(z.end - z.start).toBe(MIN_WINDOW_MS);
	});
	it('端近くで縮小しても範囲外へはみ出さない', () => {
		const z = zoomWindow({ start: day(50), end: day(60) }, 2, day(60), bounds);
		expect(z).toEqual({ start: day(40), end: day(60) });
	});
	it('軌跡が最小幅より短ければ軌跡全体', () => {
		const tiny = { start: T0, end: T0 + 60_000 };
		expect(zoomWindow(tiny, 0.1, T0, tiny)).toEqual(tiny);
	});
});

describe('panWindow', () => {
	it('幅を保って横へずらす', () => {
		expect(panWindow({ start: day(10), end: day(20) }, 5 * MS_PER_DAY, bounds)).toEqual({
			start: day(15),
			end: day(25)
		});
	});
	it('端で止まる', () => {
		expect(panWindow({ start: day(10), end: day(20) }, 100 * MS_PER_DAY, bounds)).toEqual({
			start: day(50),
			end: day(60)
		});
	});
});

describe('clipTrajectory', () => {
	const pts: TrajectoryPoint[] = [
		{ t: day(0), remaining: 100 },
		{ t: day(10), remaining: 0 },
		{ t: day(10), remaining: 50 }, // 購入による段差
		{ t: day(20), remaining: 30 }
	];

	it('範囲の両端に補間した点を足す', () => {
		expect(clipTrajectory(pts, { start: day(2), end: day(5) })).toEqual([
			{ t: day(2), remaining: 80 },
			{ t: day(5), remaining: 50 }
		]);
	});
	it('範囲内の点は残る', () => {
		expect(clipTrajectory(pts, { start: day(5), end: day(15) })).toEqual([
			{ t: day(5), remaining: 50 },
			{ t: day(10), remaining: 0 },
			{ t: day(10), remaining: 50 },
			{ t: day(15), remaining: 40 }
		]);
	});
	it('端が段差の時刻ちょうどなら段差の両点を残す', () => {
		expect(clipTrajectory(pts, { start: day(10), end: day(20) })).toEqual([
			{ t: day(10), remaining: 0 },
			{ t: day(10), remaining: 50 },
			{ t: day(20), remaining: 30 }
		]);
	});
	it('軌跡の外側の範囲は軌跡の端で切る', () => {
		expect(clipTrajectory(pts, { start: day(-5), end: day(100) })).toEqual(pts);
	});
	it('重ならなければ空', () => {
		expect(clipTrajectory(pts, { start: day(30), end: day(40) })).toEqual([]);
		expect(clipTrajectory([], { start: day(0), end: day(1) })).toEqual([]);
	});
});
