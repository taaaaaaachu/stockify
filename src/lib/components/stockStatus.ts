import type { StockStatus } from '#lib/domain/dashboard.js';

export const statusLabel: Record<StockStatus, string> = {
	unknown: '推定中',
	ok: '十分',
	restock: 'そろそろ購入',
	depleted: '在庫切れ',
	low: '在庫わずか'
};

/** 状態の色(Tailwind の背景色クラス)。バッジと残量バーで共有する。 */
export const statusBg: Record<StockStatus, string> = {
	unknown: 'bg-muted-foreground',
	ok: 'bg-green-600',
	restock: 'bg-amber-600',
	depleted: 'bg-destructive',
	low: 'bg-amber-600'
};
