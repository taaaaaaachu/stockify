import { describe, it, expect } from 'vitest';
import {
	activeSubscriptionSchedules,
	buildDashboard,
	buildRow,
	filterByMode,
	lowStockList,
	shoppingList
} from './dashboard';
import { MS_PER_DAY } from './estimate';
import type { AppSettings, ItemBundle } from '#lib/repo/types.js';
import type { Purchase, StockItem, Subscription } from '#lib/types.js';

const T0 = Date.UTC(2026, 0, 1);
const day = (n: number) => T0 + n * MS_PER_DAY;

const settings: AppSettings = { defaultLeadTimeDays: 7 };

const item = (over: Partial<StockItem> = {}): StockItem => ({
	id: 'i',
	name: '品目',
	unit: 'ml',
	category: null,
	leadTimeDays: null,
	provisionalDaysToDeplete: null,
	trackingMode: 'estimated',
	lowStockThreshold: null,
	...over
});

const purchase = (dayN: number, volume: number, itemId = 'i'): Purchase => ({
	id: `p${dayN}`,
	itemId,
	volume,
	price: null,
	purchasedAt: day(dayN),
	source: 'manual'
});

const bundle = (over: Partial<ItemBundle> = {}): ItemBundle => ({
	item: item(),
	purchases: [],
	ranOutEvents: [],
	adjustments: [],
	subscriptions: [],
	...over
});

describe('buildRow: 状態判定', () => {
	it('レートが出せなければ unknown', () => {
		const row = buildRow(bundle({ purchases: [purchase(0, 300)] }), settings, day(10));
		expect(row.status).toBe('unknown');
		expect(row.estimate.ratePerDay).toBeNull();
	});

	it('残量が十分なら ok', () => {
		const b = bundle({
			item: item({ provisionalDaysToDeplete: 30 }),
			purchases: [purchase(0, 300)] // 10ml/day、枯渇30日目、推奨は余裕を見て約19日目
		});
		const row = buildRow(b, settings, day(10));
		expect(row.status).toBe('ok');
	});

	it('購入推奨日を過ぎたら restock', () => {
		const b = bundle({
			item: item({ provisionalDaysToDeplete: 30 }),
			purchases: [purchase(0, 300)] // 推奨は約19日目
		});
		const row = buildRow(b, settings, day(25));
		expect(row.status).toBe('restock');
	});

	it('残量が尽きたら depleted', () => {
		const b = bundle({
			item: item({ provisionalDaysToDeplete: 30 }),
			purchases: [purchase(0, 300)] // 枯渇30日目
		});
		const row = buildRow(b, settings, day(35));
		expect(row.status).toBe('depleted');
	});

	const sub = (over: Partial<Subscription> = {}): Subscription => ({
		id: 's',
		itemId: 'i',
		intervalDays: 30,
		nextDeliveryAt: day(28),
		volumePerDelivery: 300,
		quantityPerDelivery: 1,
		paused: false,
		...over
	});

	it('次回配送が枯渇前に届き、予備もある定期便品目は購入推奨対象外で ok 扱い', () => {
		const b = bundle({
			item: item({ provisionalDaysToDeplete: 30 }), // 1 本で枯渇30日目
			purchases: [purchase(0, 300), { ...purchase(0, 300), id: 'spare' }], // 予備 1 本
			subscriptions: [sub({ nextDeliveryAt: day(28) })] // 30 日ごとに 1 本届く
		});
		const row = buildRow(b, settings, day(25));
		expect(row.hasActiveSubscription).toBe(true);
		const rec = row.estimate.recommendedPurchaseAt;
		expect(rec === null || rec > day(25 + 180)).toBe(true); // 推奨日があっても半年以上先
		expect(row.status).toBe('ok');
	});

	it('定期便があっても次回配送が枯渇に間に合わなければ restock(スキップ等)', () => {
		const b = bundle({
			item: item({ provisionalDaysToDeplete: 30 }), // 枯渇30日目
			purchases: [purchase(0, 300)],
			subscriptions: [sub({ nextDeliveryAt: day(45) })] // スキップで枯渇の先へ
		});
		const row = buildRow(b, settings, day(25));
		expect(row.hasActiveSubscription).toBe(true);
		expect(row.estimate.recommendedPurchaseAt).not.toBeNull();
		expect(row.status).toBe('restock');
	});

	it('一時停止中の定期便は補充とみなさない(購入推奨が出る)', () => {
		const b = bundle({
			item: item({ provisionalDaysToDeplete: 30 }),
			purchases: [purchase(0, 300)],
			subscriptions: [sub({ nextDeliveryAt: day(28), paused: true })]
		});
		const row = buildRow(b, settings, day(25));
		expect(row.hasActiveSubscription).toBe(false);
		expect(row.status).toBe('restock');
	});

	it('配送が枯渇前に届いても、量(内容量 × 個数)が足りなければ restock', () => {
		// 27日時点で残量 30(10/日)。28日に 20×2 = 40 届いても 20+40 = 60 → 34日に尽きる(次の配送は58日)。
		// 推奨日 = 27 + 7 / 1.256 − 7 ≈ 25.6日目で、もう過ぎている。量を見ない旧方式では推奨なしだった。
		const b = bundle({
			item: item({ provisionalDaysToDeplete: 30 }),
			purchases: [purchase(0, 300)],
			subscriptions: [sub({ nextDeliveryAt: day(28), volumePerDelivery: 20, quantityPerDelivery: 2 })]
		});
		const row = buildRow(b, settings, day(27));
		expect(row.estimate.recommendedPurchaseAt).not.toBeNull();
		expect(row.status).toBe('restock');
	});
});

describe('activeSubscriptionSchedules', () => {
	it('一時停止中を除き、1 回の量は 内容量 × 個数', () => {
		const s = (id: string, paused: boolean): Subscription => ({
			id,
			itemId: 'i',
			intervalDays: 14,
			nextDeliveryAt: day(3),
			volumePerDelivery: 250,
			quantityPerDelivery: 3,
			paused
		});
		expect(activeSubscriptionSchedules(bundle({ subscriptions: [s('a', false), s('b', true)] }))).toEqual([
			{ nextDeliveryAt: day(3), intervalDays: 14, volume: 750 }
		]);
	});
});

describe('buildDashboard: 並び順', () => {
	it('リードタイムが同じなら枯渇が近い順に並び、推定不能は末尾', () => {
		const soon = bundle({
			item: item({ id: 'soon', name: 'soon', provisionalDaysToDeplete: 10 }),
			purchases: [{ ...purchase(0, 100, 'soon'), id: 'ps' }] // 10ml/day、枯渇10日目
		});
		const later = bundle({
			item: item({ id: 'later', name: 'later', provisionalDaysToDeplete: 100 }),
			purchases: [{ ...purchase(0, 100, 'later'), id: 'pl' }] // 1ml/day、枯渇100日目
		});
		const unknown = bundle({
			item: item({ id: 'unknown', name: 'unknown' }),
			purchases: [{ ...purchase(0, 100, 'unknown'), id: 'pu' }] // レート不能
		});

		const rows = buildDashboard([later, unknown, soon], settings, day(0));
		expect(rows.map((r) => r.item.id)).toEqual(['soon', 'later', 'unknown']);
	});

	it('枯渇が遅くても、リードタイムが長く推奨日が早い品目を上にする', () => {
		// slow: 10日目に枯渇・リードタイム 1 日。long: 14日目に枯渇・リードタイム 14 日(推奨日はもう過ぎた)。
		const slow = bundle({
			item: item({ id: 'slow', name: 'slow', provisionalDaysToDeplete: 10, leadTimeDays: 1 }),
			purchases: [{ ...purchase(0, 100, 'slow'), id: 'ps' }]
		});
		const long = bundle({
			item: item({ id: 'long', name: 'long', provisionalDaysToDeplete: 14, leadTimeDays: 14 }),
			purchases: [{ ...purchase(0, 140, 'long'), id: 'pl' }]
		});
		const rows = buildDashboard([slow, long], settings, day(0));
		expect(rows.map((r) => r.item.id)).toEqual(['long', 'slow']);
	});

	it('定期便で足りる品目(推奨日なし)は、推奨日のある品目の後、推定不能の前', () => {
		const covered = bundle({
			item: item({ id: 'covered', name: 'covered', provisionalDaysToDeplete: 10 }),
			purchases: [{ ...purchase(0, 100, 'covered'), id: 'pc' }],
			subscriptions: [
				{
					id: 'sc',
					itemId: 'covered',
					intervalDays: 10,
					nextDeliveryAt: day(5),
					volumePerDelivery: 200,
					quantityPerDelivery: 1,
					paused: false
				}
			]
		});
		const far = bundle({
			item: item({ id: 'far', name: 'far', provisionalDaysToDeplete: 300 }),
			purchases: [{ ...purchase(0, 300, 'far'), id: 'pf' }]
		});
		const unknown = bundle({
			item: item({ id: 'unknown', name: 'unknown' }),
			purchases: [{ ...purchase(0, 100, 'unknown'), id: 'pu' }]
		});
		const rows = buildDashboard([unknown, covered, far], settings, day(0));
		expect(rows.map((r) => r.item.id)).toEqual(['far', 'covered', 'unknown']);
	});
});

describe('shoppingList', () => {
	it('restock/depleted かつ定期便なしの品目だけ集める', () => {
		const restock = bundle({
			item: item({ id: 'restock', name: 'restock', provisionalDaysToDeplete: 30 }),
			purchases: [{ ...purchase(0, 300, 'restock'), id: 'pr' }]
		});
		const ok = bundle({
			item: item({ id: 'ok', name: 'ok', provisionalDaysToDeplete: 100 }),
			purchases: [{ ...purchase(0, 300, 'ok'), id: 'po' }]
		});
		const rows = buildDashboard([restock, ok], settings, day(25));
		const list = shoppingList(rows);
		expect(list.map((r) => r.item.id)).toEqual(['restock']);
	});

	it('次回配送が間に合う定期便品目は除外、間に合わない品目は載る', () => {
		const covered = bundle({
			item: item({ id: 'covered', name: 'covered', provisionalDaysToDeplete: 30 }),
			purchases: [{ ...purchase(0, 300, 'covered'), id: 'pc' }],
			subscriptions: [
				{
					id: 'sc',
					itemId: 'covered',
					intervalDays: 30,
					nextDeliveryAt: day(28), // 枯渇30日前に届く
					volumePerDelivery: 300,
					quantityPerDelivery: 1,
					paused: false
				}
			]
		});
		const uncovered = bundle({
			item: item({ id: 'uncovered', name: 'uncovered', provisionalDaysToDeplete: 30 }),
			purchases: [{ ...purchase(0, 300, 'uncovered'), id: 'pu' }],
			subscriptions: [
				{
					id: 'su',
					itemId: 'uncovered',
					intervalDays: 30,
					nextDeliveryAt: day(45), // 枯渇に間に合わない(スキップ相当)
					volumePerDelivery: 300,
					quantityPerDelivery: 1,
					paused: false
				}
			]
		});
		const list = shoppingList(buildDashboard([covered, uncovered], settings, day(25)));
		expect(list.map((r) => r.item.id)).toEqual(['uncovered']);
	});
});

describe('手動モード: 在庫わずか(ADR 0013)', () => {
	const manual = (id: string, threshold: number | null, over: Partial<ItemBundle> = {}) =>
		bundle({
			item: item({ id, name: id, trackingMode: 'manual', lowStockThreshold: threshold, provisionalDaysToDeplete: 1 }),
			...over
		});
	const usage = (dayN: number, volume: number, itemId: string) => ({ id: `u${itemId}${dayN}`, itemId, at: day(dayN), volume });

	it('閾値 2・残量 1 で在庫わずかに出て、購入で残量 3 になると消える', () => {
		const low = manual('電池', 2, { purchases: [purchase(0, 4, '電池')], usageEvents: [usage(10, 3, '電池')] });
		const before = buildDashboard([low], settings, day(20));
		expect(before[0].estimate.remaining).toBe(1);
		expect(before[0].status).toBe('low');
		expect(lowStockList(before).map((r) => r.item.id)).toEqual(['電池']);

		low.purchases.push({ ...purchase(15, 2, '電池'), id: 'p-more' });
		const after = buildDashboard([low], settings, day(20));
		expect(after[0].estimate.remaining).toBe(3);
		expect(after[0].status).toBe('ok');
		expect(lowStockList(after)).toEqual([]);
	});

	it('残量がちょうど閾値なら在庫わずか、閾値 null なら出ない', () => {
		const eq = manual('eq', 2, { purchases: [purchase(0, 2, 'eq')] });
		const none = manual('none', null, { purchases: [purchase(0, 0.5, 'none')] });
		const rows = buildDashboard([eq, none], settings, day(5));
		expect(lowStockList(rows).map((r) => r.item.id)).toEqual(['eq']);
	});

	it('手動品目は残量 0 でも購入推奨リストに決して出ない', () => {
		const empty = manual('empty', 2, { purchases: [purchase(0, 1, 'empty')], ranOutEvents: [{ id: 'r', itemId: 'empty', at: day(1) }] });
		const rows = buildDashboard([empty], settings, day(400));
		expect(rows[0].estimate.depletionAt).toBeNull();
		expect(rows[0].estimate.recommendedPurchaseAt).toBeNull();
		expect(shoppingList(rows)).toEqual([]);
		expect(rows[0].status).toBe('low');
	});

	it('イベントが無ければ unknown、最終確認日は最後のイベント日時', () => {
		expect(buildRow(manual('x', 2), settings, day(1)).status).toBe('unknown');
		const row = buildRow(
			manual('y', null, { purchases: [purchase(0, 5, 'y')], usageEvents: [usage(7, 1, 'y'), usage(30, 1, 'y')] }),
			settings,
			day(10)
		);
		expect(row.lastEventAt).toBe(day(7)); // 未来の使用は数えない
	});
});

describe('filterByMode', () => {
	const rows = buildDashboard(
		[
			bundle({ item: item({ id: 'a', name: 'a' }), purchases: [purchase(0, 10, 'a')] }),
			bundle({ item: item({ id: 'm', name: 'm', trackingMode: 'manual' }), purchases: [purchase(0, 10, 'm')] }),
			bundle({ item: item({ id: 'b', name: 'b', provisionalDaysToDeplete: 5 }), purchases: [purchase(0, 10, 'b')] })
		],
		settings,
		day(1)
	);
	const ids = (mode: Parameters<typeof filterByMode>[1]) => filterByMode(rows, mode).map((r) => r.item.id);

	it('all は全件をそのままの順で返す', () => {
		expect(ids('all')).toEqual(rows.map((r) => r.item.id));
	});
	it('モードごとに絞り込み、並び順は保つ', () => {
		expect(ids('manual')).toEqual(['m']);
		expect(ids('estimated')).toEqual(rows.map((r) => r.item.id).filter((id) => id !== 'm'));
	});
});
