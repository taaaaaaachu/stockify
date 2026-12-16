import type { ProductLink, StockItem, TrackingMode } from '#lib/types.js';
import type { AppSettings, ItemBundle } from '#lib/repo/types.js';
import {
	estimate,
	estimateInputFromItem,
	MS_PER_DAY,
	type Estimate,
	type SubscriptionSchedule
} from './estimate';

/** ダッシュボード上の品目の状態。 */
export type StockStatus =
	/** レートが出せず推定不能。 */
	| 'unknown'
	/** 十分な残量がある。 */
	| 'ok'
	/** 購入推奨日に達した(そろそろ買う)。 */
	| 'restock'
	/** 推定残量が尽きた。 */
	| 'depleted'
	/** 手動モードで、残量が在庫わずかの閾値以下(ADR 0013)。 */
	| 'low';

/** ダッシュボード 1 行分。 */
export interface DashboardRow {
	item: StockItem;
	defaultProductLink: ProductLink | null;
	estimate: Estimate;
	/** 有効(一時停止でない)な定期便があるか。 */
	hasActiveSubscription: boolean;
	status: StockStatus;
	/** 枯渇までの残り日数(切り捨てない実数)。推定不能や算出不可なら null。 */
	daysUntilDepletion: number | null;
	/** 残量バーの満量基準(購入内容量の最大値)。購入が無ければ null。 */
	capacity: number | null;
	/** 残量の割合(0〜1)。capacity か残量が無ければ null。 */
	remainingFraction: number | null;
	/** 最後のイベント(購入・使い切り・補正・使用)の日時。手動モードの「最終確認日」。無ければ null。 */
	lastEventAt: number | null;
}

function hasActiveSubscription(bundle: ItemBundle): boolean {
	return bundle.subscriptions.some((s) => !s.paused);
}

/**
 * アクティブ(一時停止でない)な定期便の配送予定。
 * 将来の残量に織り込み、補充で足りるかの判定に使う(ADR 0001 改訂・ADR 0002 再改訂)。
 */
export function activeSubscriptionSchedules(bundle: ItemBundle): SubscriptionSchedule[] {
	return bundle.subscriptions
		.filter((s) => !s.paused)
		.map((s) => ({
			nextDeliveryAt: s.nextDeliveryAt,
			intervalDays: s.intervalDays,
			volume: s.volumePerDelivery * s.quantityPerDelivery
		}));
}

/**
 * 手動モードの状態(ADR 0013)。推定しないので restock/depleted にはならない
 * (購入推奨リストに決して出ない)。閾値以下なら low。
 */
function manualStatusOf(remaining: number | null, threshold: number | null): StockStatus {
	if (remaining === null) return 'unknown';
	if (threshold !== null && remaining <= threshold) return 'low';
	return 'ok';
}

function statusOf(estimate: Estimate, now: number): StockStatus {
	// レートが出せず枯渇予測できない品目は unknown(残量だけ分かっても状態は判断しない)。
	if (estimate.depletionAt === null) return 'unknown';
	if (estimate.remaining !== null && estimate.remaining <= 0) return 'depleted';
	if (estimate.recommendedPurchaseAt !== null && estimate.recommendedPurchaseAt <= now) {
		return 'restock';
	}
	return 'ok';
}

/** 1 品目のバンドルから推定・状態を組み立てる。 */
export function buildRow(bundle: ItemBundle, settings: AppSettings, now: number): DashboardRow {
	const active = hasActiveSubscription(bundle);
	const input = estimateInputFromItem(bundle.item, {
		defaultLeadTimeDays: settings.defaultLeadTimeDays,
		subscriptions: activeSubscriptionSchedules(bundle),
		purchases: bundle.purchases,
		ranOutEvents: bundle.ranOutEvents,
		adjustments: bundle.adjustments,
		usageEvents: bundle.usageEvents
	});
	const est = estimate(input, now);
	const daysUntilDepletion =
		est.depletionAt !== null ? (est.depletionAt - now) / MS_PER_DAY : null;

	const capacity =
		bundle.purchases.length > 0
			? Math.max(...bundle.purchases.map((p) => p.volume))
			: null;
	const remainingFraction =
		capacity !== null && capacity > 0 && est.remainingClamped !== null
			? Math.min(1, est.remainingClamped / capacity)
			: null;

	// 履歴が長くても引数の上限に当たらないよう、spread ではなく畳み込みで求める。
	const lastEventAt = [
		bundle.purchases.map((p) => p.purchasedAt),
		bundle.ranOutEvents.map((e) => e.at),
		bundle.adjustments.map((a) => a.at),
		(bundle.usageEvents ?? []).map((u) => u.at)
	]
		.flat()
		.filter((t) => t <= now)
		.reduce((max, t) => Math.max(max, t), -Infinity);

	return {
		item: bundle.item,
		defaultProductLink: bundle.productLinks?.[0] ?? null,
		estimate: est,
		hasActiveSubscription: active,
		status:
			bundle.item.trackingMode === 'manual'
				? manualStatusOf(est.remaining, bundle.item.lowStockThreshold)
				: statusOf(est, now),
		daysUntilDepletion,
		capacity,
		remainingFraction,
		lastEventAt: Number.isFinite(lastEventAt) ? lastEventAt : null
	};
}

/** 並び順の段: 0 = 購入推奨日あり、1 = 推奨なしだが枯渇予想あり(定期便で足りる)、2 = 推定不能。 */
function urgency(row: DashboardRow): { tier: number; at: number } {
	const { recommendedPurchaseAt, depletionAt } = row.estimate;
	if (recommendedPurchaseAt !== null) return { tier: 0, at: recommendedPurchaseAt };
	if (depletionAt !== null) return { tier: 1, at: depletionAt };
	return { tier: 2, at: 0 };
}

/**
 * 全品目のダッシュボード行を組み立て、緊急な順に並べる(ADR 0001 改訂)。
 *  - 購入推奨日が早いものほど上(リードタイムが品目ごとに違っても、買うべき順になる)。
 *  - 推奨日の無い品目は後ろ。そのうち枯渇予想のある品目(定期便で足りる)は枯渇予想日の順、
 *    推定不能の品目は末尾。
 *  - 同着は品目名で安定的に並べる。
 */
export function buildDashboard(
	bundles: ItemBundle[],
	settings: AppSettings,
	now: number
): DashboardRow[] {
	const rows = bundles.map((b) => buildRow(b, settings, now));
	return rows.sort((a, b) => {
		const ua = urgency(a);
		const ub = urgency(b);
		return ua.tier - ub.tier || ua.at - ub.at || a.item.name.localeCompare(b.item.name, 'ja');
	});
}

/**
 * 買い物リスト: そろそろ買う/尽きた品目を集める。ダッシュボード行から派生する(緊急な順のまま)。
 *
 * 定期便による除外はもう status に織り込まれている(ADR 0002 改訂): 次回配送が枯渇前に届く品目は
 * 購入推奨日が出ず 'ok' になるため、ここでは status だけで判定すれば足りる。スキップ等で補充が
 * 間に合わなくなった定期便品目は 'restock'/'depleted' となり、自動的にリストへ復帰する。
 */
export function shoppingList(rows: DashboardRow[]): DashboardRow[] {
	return rows.filter((r) => r.status === 'restock' || r.status === 'depleted');
}

/** 在庫わずか: 手動モードで残量が閾値以下の品目(ADR 0013)。購入等で閾値を上回れば外れる。 */
export function lowStockList(rows: DashboardRow[]): DashboardRow[] {
	return rows.filter((r) => r.status === 'low');
}

/** 管理モードで絞り込む。'all' なら全件(並び順はそのまま)。 */
export function filterByMode(rows: DashboardRow[], mode: TrackingMode | 'all'): DashboardRow[] {
	return mode === 'all' ? rows : rows.filter((r) => r.item.trackingMode === mode);
}
