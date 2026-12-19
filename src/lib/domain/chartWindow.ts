import type { TrajectoryPoint } from './estimate';

/** 残量グラフで表示する時間範囲(epoch ミリ秒、両端を含む)。 */
export interface ChartWindow {
	start: number;
	end: number;
}

export type ChartPreset = '1h' | '1d' | '1w' | '1m' | 'all';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** プリセットの幅。'all' は軌跡全体。 */
export const PRESET_WIDTH: Record<Exclude<ChartPreset, 'all'>, number> = {
	'1h': HOUR,
	'1d': DAY,
	'1w': 7 * DAY,
	'1m': 30 * DAY
};

/** ズームで縮められる最小の幅(10分)。 */
export const MIN_WINDOW_MS = 10 * 60 * 1000;

/** 軌跡全体の時間範囲。点が無ければ null。 */
export function trajectoryBounds(points: TrajectoryPoint[]): ChartWindow | null {
	if (points.length === 0) return null;
	return { start: points[0].t, end: points[points.length - 1].t };
}

/**
 * 範囲を bounds の内側に収める。幅が bounds より広ければ bounds そのもの、
 * 狭ければ幅を保ったまま内側へ寄せる。
 */
export function clampWindow(win: ChartWindow, bounds: ChartWindow): ChartWindow {
	const width = win.end - win.start;
	const boundsWidth = bounds.end - bounds.start;
	if (width >= boundsWidth) return { ...bounds };
	if (win.start < bounds.start) return { start: bounds.start, end: bounds.start + width };
	if (win.end > bounds.end) return { start: bounds.end - width, end: bounds.end };
	return { ...win };
}

/** プリセットの範囲。右端を軌跡の末尾(現在)に揃え、軌跡の外へははみ出さない。 */
export function presetWindow(preset: ChartPreset, bounds: ChartWindow): ChartWindow {
	if (preset === 'all') return { ...bounds };
	return clampWindow({ start: bounds.end - PRESET_WIDTH[preset], end: bounds.end }, bounds);
}

/**
 * anchor の時刻を画面上の同じ位置に保ったまま、幅を factor 倍にする(factor < 1 で拡大)。
 * 幅は MIN_WINDOW_MS 以上・bounds の幅以下に収める。
 */
export function zoomWindow(
	win: ChartWindow,
	factor: number,
	anchor: number,
	bounds: ChartWindow
): ChartWindow {
	const width = win.end - win.start;
	const boundsWidth = bounds.end - bounds.start;
	const minWidth = Math.min(MIN_WINDOW_MS, boundsWidth);
	const newWidth = Math.min(Math.max(width * factor, minWidth), boundsWidth);
	const ratio = width > 0 ? (anchor - win.start) / width : 0.5;
	const start = anchor - ratio * newWidth;
	return clampWindow({ start, end: start + newWidth }, bounds);
}

/** 幅を保ったまま deltaMs だけ横へずらす(正で未来側)。 */
export function panWindow(win: ChartWindow, deltaMs: number, bounds: ChartWindow): ChartWindow {
	return clampWindow({ start: win.start + deltaMs, end: win.end + deltaMs }, bounds);
}

/** t における残量を線形補間で求める。points は時刻順で、t は両端の内側にあること。 */
function interpolate(points: TrajectoryPoint[], t: number): number {
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1];
		const b = points[i];
		if (t <= b.t) {
			if (b.t === a.t) return b.remaining;
			return a.remaining + ((t - a.t) / (b.t - a.t)) * (b.remaining - a.remaining);
		}
	}
	return points[points.length - 1].remaining;
}

/**
 * 範囲内の点だけを残し、範囲の両端には補間した点を足す。
 * 範囲が軌跡と重ならなければ空。
 */
export function clipTrajectory(points: TrajectoryPoint[], win: ChartWindow): TrajectoryPoint[] {
	const bounds = trajectoryBounds(points);
	if (bounds === null) return [];
	const start = Math.max(win.start, bounds.start);
	const end = Math.min(win.end, bounds.end);
	if (start > end) return [];

	// 端ちょうどの点(購入による縦の段差で同時刻に2点ある場合も)はそのまま残し、
	// 端に点が無いときだけ補間した点を足す。
	const inside = points.filter((p) => p.t >= start && p.t <= end);
	const out = [...inside];
	if (out.length === 0 || out[0].t !== start) {
		out.unshift({ t: start, remaining: interpolate(points, start) });
	}
	if (out[out.length - 1].t !== end) out.push({ t: end, remaining: interpolate(points, end) });
	return out;
}
