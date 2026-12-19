import { describe, it, expect } from 'vitest';
import {
	consumptionRatePerDay,
	estimate,
	effectiveRanOutAt,
	mergeClose,
	spreadDays,
	projectedDepletionAt,
	rateVariation,
	CV_PRIOR,
	SAFETY_Z,
	walkRemaining,
	weightedRatePerDay,
	MS_PER_DAY,
	type EstimateInput,
	type RateInterval
} from './estimate';
import type { Purchase, RanOutEvent, RemainingAdjustment } from '#lib/types.js';

// テスト用の基準日時(2026-01-01T00:00:00Z)。
const T0 = Date.UTC(2026, 0, 1);
const day = (n: number) => T0 + n * MS_PER_DAY;

const purchase = (dayN: number, volume: number, id = `p${dayN}`): Purchase => ({
	id,
	itemId: 'item',
	volume,
	price: null,
	purchasedAt: day(dayN),
	source: 'manual'
});

const ranOut = (dayN: number, id = `r${dayN}`): RanOutEvent => ({
	id,
	itemId: 'item',
	at: day(dayN)
});

const adjust = (dayN: number, remaining: number, id = `a${dayN}`): RemainingAdjustment => ({
	id,
	itemId: 'item',
	at: day(dayN),
	remaining
});

const baseInput = (over: Partial<EstimateInput> = {}): EstimateInput => ({
	provisionalDaysToDeplete: null,
	leadTimeDays: null,
	defaultLeadTimeDays: 7,
	subscriptions: [],
	purchases: [],
	ranOutEvents: [],
	adjustments: [],
	...over
});

describe('consumptionRatePerDay', () => {
	it('データが無ければ null', () => {
		expect(consumptionRatePerDay(baseInput())).toBeNull();
	});

	it('購入 1 件のみで仮の値が無ければ null', () => {
		expect(consumptionRatePerDay(baseInput({ purchases: [purchase(0, 300)] }))).toBeNull();
	});

	it('仮の値: 初回内容量 ÷ 想定日数', () => {
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30
		});
		// 300ml を 30 日 → 10ml/day
		expect(consumptionRatePerDay(input)).toBeCloseTo(10, 10);
	});

	it('長期平均: (累計 − 直近) ÷ (初回〜直近)', () => {
		// 0日:400, 40日:400, 80日:400 を購入。累計1200 − 直近400 = 800 を 80 日で消費 → 10ml/day
		const input = baseInput({
			purchases: [purchase(0, 400), purchase(40, 400), purchase(80, 400)]
		});
		expect(consumptionRatePerDay(input)).toBeCloseTo(10, 10);
	});

	it('長期平均は購入間隔のブレを平均化する(早買いでも過大評価しない)', () => {
		// 実際の消費は 10ml/day。40日ごとに 400ml 使い切るが、毎回 10 日早く買い足す。
		// 購入: 0, 30, 60, 120(最後だけ長め)… ではなく等間隔でも一貫することを確認。
		const input = baseInput({
			purchases: [purchase(0, 400), purchase(40, 400), purchase(80, 400), purchase(120, 400)]
		});
		// (1600 − 400) / 120 = 10
		expect(consumptionRatePerDay(input)).toBeCloseTo(10, 10);
	});

	it('仮の値は最古の擬似観測として混ざり、購入を重ねるほど薄まる', () => {
		// 仮の値なら 80ml/day。購入履歴は 10ml/day。
		const purchases = [0, 40, 80, 120, 160, 200, 240].map((d) => purchase(d, 400));
		const rateAfter = (n: number) =>
			consumptionRatePerDay(baseInput({ purchases: purchases.slice(0, n), provisionalDaysToDeplete: 5 }))!;
		// 2 区間の時点で、仮の値(80)より履歴(10)にずっと近い。
		expect(rateAfter(3)).toBeGreaterThan(10);
		expect(rateAfter(3)).toBeLessThan(15);
		// 区間が増えるほど 10 へ近づく。
		expect(rateAfter(7)).toBeLessThan(rateAfter(3));
		expect(rateAfter(7)).toBeLessThan(11);
	});

	it('使い切り 2 件の区間は、空のあいだを数えない(空〜空の購入量 ÷ 最初の購入から次の空まで)', () => {
		// 10日で空 → 12日に 500ml 購入 → 20日で再度空。空の 10〜12 日は在庫が無く消費していない。
		// 500 / (20 − 12) = 62.5ml/day(空白を数える旧方式は 500/10 = 50 と過小だった)。
		const input = baseInput({
			purchases: [purchase(0, 500), purchase(12, 500)],
			ranOutEvents: [ranOut(10), ranOut(20)]
		});
		expect(consumptionRatePerDay(input)).toBeCloseTo(62.5, 10);
	});

	it('毎回 5 日空けて買う人でも、使い切りを記録していれば在庫があるときのレートになる', () => {
		// 30 日で 1 本使い切り、5 日後に買う。真のレートは 1/30。
		const purchases = [0, 35, 70, 105, 140, 175].map((d) => purchase(d, 1));
		const ranOutEvents = [30, 65, 100, 135, 170].map((d) => ranOut(d));
		expect(consumptionRatePerDay(baseInput({ purchases }))).toBeCloseTo(1 / 35, 6); // 購入だけでは空白を見分けられない
		expect(consumptionRatePerDay(baseInput({ purchases, ranOutEvents }))).toBeCloseTo(1 / 30, 6);
	});

	it('ごく短時間の2購入(期間 < 1日)ではレートが爆発せず仮の値へ落ちる', () => {
		// 同日にほぼ同時刻の2購入。長期平均だと極小時間で割って爆発する。
		const input = baseInput({
			purchases: [purchase(0, 500), { ...purchase(0, 500, 'p2'), purchasedAt: day(0) + 60_000 }],
			provisionalDaysToDeplete: 20
		});
		// 仮の値 500/20 = 25 を採用(爆発した巨大値にならない)。
		expect(consumptionRatePerDay(input)).toBeCloseTo(25, 6);
	});

	it('購入 2 件が 1 日強しか離れていなくても、レートが跳ねない(最初の区間は 7 日未満をまとめる)', () => {
		// 12 個・仮 60 日(0.2/日)。旧方式は 0.9 日後なら 0.2、1.0 日後なら 12 と跳ねた。
		const rateWithGap = (gap: number) =>
			consumptionRatePerDay(
				baseInput({ purchases: [purchase(0, 12), purchase(gap, 12, 'p2')], provisionalDaysToDeplete: 60 })
			)!;
		for (const gap of [0.9, 1, 1.5, 6.9]) expect(rateWithGap(gap)).toBeCloseTo(0.2, 10);
		// 7 日以上離れたら観測として使い、仮の値(2 週間分)と混ぜる。観測のレート 12/gap と仮の値の間。
		for (const gap of [7, 30]) {
			expect(rateWithGap(gap)).toBeGreaterThan(0.2);
			expect(rateWithGap(gap)).toBeLessThan(12 / gap);
		}
	});

	it('仮の値が実態から大きく外れていても、数回の購入で実態に近づく', () => {
		// 実際は 30 日で 1 本(1/30)。仮の値が 6 倍長い(180 日)場合と、4 倍短い(7 日)場合。
		const purchases = [0, 30, 60, 90].map((d) => purchase(d, 1));
		const truth = 1 / 30;
		const tooLong = consumptionRatePerDay(baseInput({ purchases: purchases.slice(0, 3), provisionalDaysToDeplete: 180 }))!;
		expect(tooLong).toBeGreaterThan(0.8 * truth); // 購入 3 件で 8 割以上(旧方式は 0.41 倍)
		const tooShort = consumptionRatePerDay(baseInput({ purchases, provisionalDaysToDeplete: 7 }))!;
		expect(tooShort).toBeLessThan(1.25 * truth);
		expect(tooShort).toBeGreaterThan(truth);
	});

	it('仮の値が無く、最初の 2 購入が 7 日以内なら 1 件にまとめて推定不能のまま', () => {
		const input = baseInput({ purchases: [purchase(0, 12), purchase(1, 12, 'p2')] });
		expect(consumptionRatePerDay(input)).toBeNull();
	});

	it('内容量 0 の初回では仮の値を採らず null', () => {
		const input = baseInput({
			purchases: [purchase(0, 0)],
			provisionalDaysToDeplete: 30
		});
		expect(consumptionRatePerDay(input)).toBeNull();
	});

	it('直近の消費増(倍増)に、素朴な平均より速く追従する(recency 減衰)', () => {
		// 前半 3 サイクル=30日/300ml(10ml/day)、後半 3 サイクル=15日/300ml(20ml/day)。
		const ranOutEvents = [0, 30, 60, 90, 105, 120, 135].map((d) => ranOut(d));
		const purchases = [30, 60, 90, 105, 120, 135].map((d) => purchase(d, 300));
		const rate = consumptionRatePerDay(baseInput({ purchases, ranOutEvents }));
		// 素朴な等重み平均は 1800/135 = 13.33。減衰(H=3)は直近の 20 側へ寄って ≈15。
		expect(rate).not.toBeNull();
		expect(rate!).toBeGreaterThan(13.34); // 等重み平均より必ず上(直近を重く見る)
		expect(rate!).toBeLessThan(20); // ただし急には飛びつかない
		// 同時刻の購入は使い切りの後とみなすので、最初の空〜空(0〜30 日)は購入が無く観測にならない。
		expect(rate!).toBeCloseTo(15.75, 1);
	});

	// 統合プール(使い切り区間 + 最後の使い切い以降の tail 購入区間)。
	// 使い切りで 10ml/日 を確立した想定: 使い切り 0/30/60/90 日、各窓に 300ml 購入。
	const establishedRanOuts = () => [0, 30, 60, 90].map((d) => ranOut(d));
	const inWindowPurchases = () => [30, 60, 90].map((d) => purchase(d, 300)); // 各使い切り区間に 300ml

	it('使い切りをマメに記録(tail 無し)なら使い切りレートのまま(回帰なし)', () => {
		const rate = consumptionRatePerDay(
			baseInput({ ranOutEvents: establishedRanOuts(), purchases: inWindowPurchases() })
		);
		expect(rate).toBeCloseTo(10, 6);
	});

	it('使い切りが古くなり最近の購入が別ペースなら購入側へ寄る(統合プール)', () => {
		// tail: 最後の使い切り(90日)以降、15日ごと(=20ml/日ペース)に購入。
		const tail = [105, 120, 135].map((d) => purchase(d, 300));
		const rate = consumptionRatePerDay(
			baseInput({
				ranOutEvents: establishedRanOuts(),
				purchases: [...inWindowPurchases(), ...tail]
			})
		);
		expect(rate).not.toBeNull();
		expect(rate!).toBeGreaterThan(10.5); // 使い切りだけの 10 から購入(20)側へ動く
		expect(rate!).toBeLessThan(20); // ただし使い切りの重みが残り急には寄らない
		// 90 日の購入は使い切りの後とみなすので、tail は 90→105→120→135 の 3 区間。
		expect(rate!).toBeCloseTo(14.03, 1);
	});

	it('tail が使い切りと同ペースならドリフトしない', () => {
		// tail も 30日ごと(=10ml/日)なら統合しても 10 のまま。
		const tail = [120, 150, 180].map((d) => purchase(d, 300));
		const rate = consumptionRatePerDay(
			baseInput({
				ranOutEvents: establishedRanOuts(),
				purchases: [...inWindowPurchases(), ...tail]
			})
		);
		expect(rate).toBeCloseTo(10, 6);
	});
});

describe('mergeClose: 近いものをまとめる', () => {
	const at = (d: number, v = 1) => ({ at: day(d), v });
	const sum = (a: { at: number; v: number }, b: { at: number; v: number }) => ({ at: a.at, v: a.v + b.v });

	it('最初の区間は fallbackDays 未満をまとめる', () => {
		expect(mergeClose([at(0), at(6), at(20)], 7, sum)).toEqual([at(0, 2), at(20)]);
	});

	it('2 つ目以降は 1 つ前の区間の 1/4 未満をまとめる', () => {
		// 0→60 の次の 60→61 は 60/4 = 15 日未満なのでまとめる。61→120 は区間として残る。
		expect(mergeClose([at(0), at(60), at(61), at(120)], 7, sum)).toEqual([at(0), at(60, 2), at(120)]);
	});

	it('まとめても量の合計は変わらない', () => {
		const merged = mergeClose([at(0), at(1), at(2), at(40), at(41)], 7, sum);
		expect(merged.reduce((s, x) => s + x.v, 0)).toBe(5);
	});
});

describe('早買いの偏り(ADR 0001 改訂)', () => {
	// 12 個を 60 日ごとに買う(真のレート 0.2 個/日)。
	const steady = [0, 60, 120, 180, 240];

	it('1.05 日後に買い足しても、その次に空で買っても 0.2 のまま', () => {
		const added = [...steady, 241.05];
		expect(consumptionRatePerDay(baseInput({ purchases: added.map((d) => purchase(d, 12)) }))).toBeCloseTo(0.2, 6);
		// 旧方式(長さの信頼度)では、次のサイクルで 0.155 まで下がっていた。
		const next = [...added, 360];
		expect(consumptionRatePerDay(baseInput({ purchases: next.map((d) => purchase(d, 12)) }))).toBeCloseTo(0.2, 6);
	});
});

describe('残量補正をレートに使う(ADR 0001 改訂)', () => {
	it('補正 2 回の差と、その間の購入から消費量を出す', () => {
		// 購入だけなら 10ml/day。補正では 0日 500 → 10日 300(購入なし)= 20ml/day。
		const purchases = [purchase(-80, 400), purchase(-40, 400)];
		const withoutAdjust = consumptionRatePerDay(baseInput({ purchases }))!;
		const withAdjust = consumptionRatePerDay(
			baseInput({ purchases, adjustments: [adjust(0, 500), adjust(10, 300)] })
		)!;
		expect(withoutAdjust).toBeCloseTo(10, 6);
		// 補正区間(信頼度 1)と、その前の購入区間(信頼度 0.5、1 区間前)の加重平均。
		const w = 0.5 * Math.pow(0.5, 1 / 3);
		expect(withAdjust).toBeCloseTo((w * 400 + 200) / (w * 40 + 10), 6);
		expect(withAdjust).toBeGreaterThan(13); // 実測の 20 側へ動く
	});

	it('補正の間に購入があれば足して数える', () => {
		// 0日 100 → 5日に 300 購入 → 20日 200。消費 = 100 + 300 − 200 = 200 を 20 日 = 10/日。
		const input = baseInput({ purchases: [purchase(5, 300)], adjustments: [adjust(0, 100), adjust(20, 200)] });
		expect(consumptionRatePerDay(input)).toBeCloseTo(10, 6);
	});

	it('続けて打ち直した補正は、後のものだけを使う(ほぼ 0 日の区間を作らない)', () => {
		// 0日 500、30日 200 と入れた直後に 30日+1分 で 250 に直した。消費 = 500 − 250 を 30 日。
		const fix: RemainingAdjustment = { ...adjust(30, 250, 'fix'), at: day(30) + 60_000 };
		const input = baseInput({ adjustments: [adjust(0, 500), adjust(30, 200), fix] });
		expect(consumptionRatePerDay(input)).toBeCloseTo(250 / (30 + 1 / 1440), 6);
	});

	it('消費が負になる区間(補正を増やした)は観測に使わない', () => {
		const input = baseInput({
			purchases: [purchase(-80, 400), purchase(-40, 400)],
			adjustments: [adjust(0, 100), adjust(10, 300)]
		});
		expect(consumptionRatePerDay(input)).toBeCloseTo(10, 6);
	});
});

describe('「空になった」の時刻の読み替え(ADR 0001 改訂)', () => {
	it('直前 24 時間以内の購入があれば、その最も早い購入の直前に起きたとみなす', () => {
		const ps = [purchase(10, 1), { ...purchase(10, 1, 'b'), purchasedAt: day(10) + 3_600_000 }];
		expect(effectiveRanOutAt(day(10.5), ps)).toBe(day(10) - 1);
		expect(effectiveRanOutAt(day(12), ps)).toBe(day(12)); // 24 時間より前の購入は無関係
	});

	it('新品を記録してから「空になった」を押しても、新品は残る', () => {
		// 30 日ごとに 1 本(1/30 本/日)。60 日に新品を記録した 1 時間後に「空になった」。
		const input = baseInput({
			purchases: [purchase(0, 1), purchase(30, 1), purchase(60, 1)],
			ranOutEvents: [{ ...ranOut(60), at: day(60) + 3_600_000 }]
		});
		const walk = walkRemaining(input, day(61))!;
		expect(walk.remaining).toBeCloseTo(1 - 1 / 30, 6);
	});

	it('残量補正は読み替えない(在庫全体の実測なので)', () => {
		const input = baseInput({
			purchases: [purchase(0, 1), purchase(30, 1), purchase(60, 1)],
			adjustments: [{ ...adjust(60, 0), at: day(60) + 3_600_000 }]
		});
		expect(walkRemaining(input, day(60) + 3_600_000)!.remaining).toBe(0);
	});
});

describe('未来の日付のイベント', () => {
	it('now より後の購入は残量にもレートにも使わない', () => {
		const purchases = [purchase(0, 300), purchase(30, 300)];
		const now = day(31);
		const withFuture = baseInput({ purchases: [...purchases, purchase(40, 3000)] });
		expect(estimate(withFuture, now)).toEqual(estimate(baseInput({ purchases }), now));
	});
});

describe('weightedRatePerDay: recency 加重', () => {
	const twoRates: RateInterval[] = [
		{ days: 30, volume: 300 }, // 古い区間: 10ml/day
		{ days: 15, volume: 300 } // 新しい区間: 20ml/day
	];

	it('単一区間はそのままレートを返す', () => {
		expect(weightedRatePerDay([{ days: 20, volume: 500 }], 3)).toBeCloseTo(25, 10);
	});

	it('半減期 ∞ は素朴な長期平均(Σvolume/Σdays)に一致する', () => {
		// (300+300)/(30+15) = 13.333…
		expect(weightedRatePerDay(twoRates, Infinity)).toBeCloseTo(600 / 45, 10);
	});

	it('半減期が短いほど最新区間のレート(20)へ寄る(単調)', () => {
		const inf = weightedRatePerDay(twoRates, Infinity)!;
		const h3 = weightedRatePerDay(twoRates, 3)!;
		const h1 = weightedRatePerDay(twoRates, 1)!;
		expect(h3).toBeGreaterThan(inf);
		expect(h1).toBeGreaterThan(h3);
		expect(h1).toBeLessThan(20); // 最新区間の値は超えない
	});

	it('全区間が同じレートなら半減期に依らず一定', () => {
		const same: RateInterval[] = [
			{ days: 30, volume: 300 },
			{ days: 60, volume: 600 }
		]; // どちらも 10ml/day
		expect(weightedRatePerDay(same, 2)).toBeCloseTo(10, 10);
		expect(weightedRatePerDay(same, Infinity)).toBeCloseTo(10, 10);
	});

	it('加重消費量が 0(全区間 volume 0)なら null', () => {
		expect(weightedRatePerDay([{ days: 30, volume: 0 }], 3)).toBeNull();
	});

	it('信頼度(quality)が低い区間ほど結果への寄与が小さい', () => {
		// 古い区間=10ml/日、新しい区間=20ml/日。新しい方の quality を下げると結果は 10 側へ寄る。
		const base: RateInterval[] = [
			{ days: 30, volume: 300, quality: 1 },
			{ days: 15, volume: 300, quality: 1 }
		];
		const lowered: RateInterval[] = [
			{ days: 30, volume: 300, quality: 1 },
			{ days: 15, volume: 300, quality: 0.5 }
		];
		expect(weightedRatePerDay(lowered, 3)!).toBeLessThan(weightedRatePerDay(base, 3)!);
	});
});

describe('estimate: 残量', () => {
	it('データが無ければ残量 null', () => {
		const e = estimate(baseInput(), day(10));
		expect(e.remaining).toBeNull();
		expect(e.remainingClamped).toBeNull();
		expect(e.depletionAt).toBeNull();
	});

	it('仮の値ベース: 初回購入からの経過で目減りする', () => {
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30 // 10ml/day
		});
		// 10 日後 → 300 − 10*10 = 200
		const e = estimate(input, day(10));
		expect(e.remaining).toBeCloseTo(200, 10);
		expect(e.remainingClamped).toBeCloseTo(200, 10);
	});

	it('複数購入は入った総量から消費を引く(タンクモデル)', () => {
		const input = baseInput({
			purchases: [purchase(0, 400), purchase(40, 400), purchase(80, 400)] // rate 10ml/day
		});
		// 80 日時点: 総投入 1200 − 10*80 = 400
		const e = estimate(input, day(80));
		expect(e.remaining).toBeCloseTo(400, 10);
	});

	// ウォーク方式への変更で負の残量(超過量)は廃止。0 で止まり、枯渇日は 0 になった時刻になる。
	it('残量は 0 で止まり、depletionAt は 0 になった時刻になる', () => {
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30 // 10ml/day
		});
		// 30 日目に 0 に達し、40 日目も 0 のまま。「10日超過」は now − depletionAt で出る。
		const e = estimate(input, day(40));
		expect(e.remaining).toBe(0);
		expect(e.remainingClamped).toBe(0);
		expect(e.depletionAt).toBeCloseTo(day(30), -1);
	});

	it('使い切りイベントを基準に残量がリセットされる', () => {
		// 購入: 0/30/60日 各300(等間隔=レート10ml/day、減衰の有無に依らず一定)。使い切り1件。
		const input = baseInput({
			purchases: [purchase(0, 300), purchase(30, 300), purchase(60, 300)],
			ranOutEvents: [ranOut(20)]
		});
		// 20日で残量0。空の間(20〜30日)は消費しない(ウォーク方式で変更。旧方式は空でも引いて 100 だった)。
		// 30日 +300 → 60日で 0 → +300 → 70日: 300 − 10*10 = 200
		const e = estimate(input, day(70));
		expect(e.remaining).toBeCloseTo(200, 10);
	});

	it('残量補正が最新なら実測値を原点にする', () => {
		const input = baseInput({
			purchases: [purchase(0, 400), purchase(40, 400)], // rate 10ml/day
			adjustments: [adjust(50, 250)]
		});
		// 基準 = 50日で残量250。以降購入なし。60日 → 250 − 10*10 = 150
		const e = estimate(input, day(60));
		expect(e.remaining).toBeCloseTo(150, 10);
	});

	it('補正と使い切りは新しい方を基準にする', () => {
		const input = baseInput({
			purchases: [purchase(0, 400), purchase(40, 400)],
			adjustments: [adjust(45, 999)], // 古い
			ranOutEvents: [ranOut(55)] // こちらが新しい → 残量0基準
		});
		// 55日で 0 のまま 60日へ(負値は廃止)。枯渇日は使い切りの時刻。
		const e = estimate(input, day(60));
		expect(e.remaining).toBe(0);
		expect(e.remainingClamped).toBe(0);
		expect(e.depletionAt).toBe(day(55));
	});
});

describe('estimate: 枯渇予想日・購入推奨日', () => {
	it('枯渇予想日 = now + 残量/レート', () => {
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30 // 10ml/day
		});
		// 10日時点で残量200 → あと20日で枯渇 = 30日目
		const e = estimate(input, day(10));
		expect(e.depletionAt).toBeCloseTo(day(30), -1);
	});

	// 仮の値だけの品目はばらつきが分からないので、変動係数は既定値 CV_PRIOR。区間の長さは仮の日数(30)。
	// 残り 30 日以内なら、切れる日 = now + 残り日数 / (1 + z·cv)。
	const margin = 1 + SAFETY_Z * CV_PRIOR;

	it('購入推奨日 = now + 枯渇までの日数 ÷ (1 + z·cv) − 既定リードタイム', () => {
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30, // 10ml/day
			defaultLeadTimeDays: 7
		});
		// 10日時点で枯渇まで 20 日。余裕を見て 20 / 1.256 ≈ 15.9 日 → 25.9日目 − 7日 ≈ 18.9日目
		const e = estimate(input, day(10));
		expect(e.depletionAt).toBeCloseTo(day(30), -1); // 表示する枯渇予想は点推定のまま
		expect(e.recommendedPurchaseAt).toBeCloseTo(day(10 + 20 / margin - 7), -1);
	});

	it('品目固有リードタイムが既定を上書きする', () => {
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30,
			defaultLeadTimeDays: 7,
			leadTimeDays: 3
		});
		const e = estimate(input, day(10));
		expect(e.recommendedPurchaseAt).toBeCloseTo(day(10 + 20 / margin - 3), -1);
	});

	it('残量 0 なら 尽きた時刻 − リードタイム(余裕は掛けない)', () => {
		const input = baseInput({ purchases: [purchase(0, 300)], provisionalDaysToDeplete: 30 });
		const e = estimate(input, day(40));
		expect(e.recommendedPurchaseAt).toBeCloseTo(day(30 - 7), -1);
	});

	const sub = (nextDay: number, volume: number, intervalDays = 30) => ({
		nextDeliveryAt: day(nextDay),
		intervalDays,
		volume
	});

	it('定期便の配送が消費を十分上回るなら購入推奨日を出さない', () => {
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30, // 10ml/day、枯渇30日目
			subscriptions: [sub(25, 400)] // 30 日ごとに 400 = 消費(300)を上回る
		});
		const e = estimate(input, day(10));
		expect(e.depletionAt).not.toBeNull();
		expect(e.recommendedPurchaseAt).toBeNull();
	});

	it('配送と消費が釣り合っていても、配送直前の残りが少なければ推奨日を出す', () => {
		// 10ml/日、30 日ごとに 300。10日時点の残量 200 → 25日の配送直前には 50(5 日分)しか残らない。
		// 点推定では 1 年もつが、消費が少し多いだけで配送前に切れる。
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30,
			subscriptions: [sub(25, 300)]
		});
		const e = estimate(input, day(10));
		expect(projectedDepletionAt(200, 10, input.subscriptions, day(10))).toBeNull();
		expect(e.recommendedPurchaseAt).not.toBeNull();
	});

	it('配送と消費が釣り合い、予備が 1 回分あれば推奨日はずっと先', () => {
		// 1 年先までのばらつきを見込むと 1 年以内に切れうるが、推奨日は半年以上先。
		// 日がたっても予備が残る限り推奨日は先へずれ続け、実際には推奨が出ない。
		const input = baseInput({
			purchases: [purchase(0, 300), purchase(0, 300, 'spare')],
			provisionalDaysToDeplete: 30,
			subscriptions: [sub(25, 300)]
		});
		const e = estimate(input, day(10));
		expect(e.recommendedPurchaseAt === null || e.recommendedPurchaseAt > day(10 + 180)).toBe(true);
	});

	it('配送がわずかに足りない釣り合いでも、点推定でなく速めのレートで切れる日を使う', () => {
		// 1 日 1 個、残り 29、30 日ごとに 25 個。点推定で切れるのは約 245 日目だが、
		// 速めのレートでは早く切れるので、推奨日は 245 − 7 日よりずっと前になる。
		const ps = [purchase(0, 30)];
		const input = baseInput({ purchases: ps, provisionalDaysToDeplete: 30, subscriptions: [sub(30, 25)] });
		const e = estimate(input, day(1));
		const point = projectedDepletionAt(29, 1, [{ nextDeliveryAt: day(30), intervalDays: 30, volume: 25 }], day(1))!;
		expect(e.recommendedPurchaseAt!).toBeLessThan(point - 7 * MS_PER_DAY - 30 * MS_PER_DAY);
	});

	it('次回配送が枯渇に間に合わなければ、定期便が無いときと同じ推奨日', () => {
		const base = { purchases: [purchase(0, 300)], provisionalDaysToDeplete: 30 };
		const late = estimate(baseInput({ ...base, subscriptions: [sub(45, 300)] }), day(10));
		const none = estimate(baseInput(base), day(10));
		expect(late.recommendedPurchaseAt).toBeCloseTo(none.recommendedPurchaseAt!, -1);
	});

	it('配送量が足りなければ、配送後に尽きる時刻から推奨日を出す', () => {
		// 10日時点で残量 200(10/日)。25日に 50 届く → 35日に尽きる。
		const input = baseInput({
			purchases: [purchase(0, 300)],
			provisionalDaysToDeplete: 30,
			subscriptions: [sub(25, 50)]
		});
		const e = estimate(input, day(10));
		expect(e.recommendedPurchaseAt).toBeCloseTo(day(10 + 25 / margin - 7), -1);
	});

	it('レートが出せなければ枯渇・推奨日とも null', () => {
		const input = baseInput({ purchases: [purchase(0, 300)] });
		const e = estimate(input, day(10));
		expect(e.depletionAt).toBeNull();
		expect(e.recommendedPurchaseAt).toBeNull();
	});
});

describe('estimate: ウォーク方式(遡及適用しない)', () => {
	it('購入を追加しても、過去区間の消費は変わらない', () => {
		const before = baseInput({ purchases: [purchase(0, 300), purchase(30, 300)] }); // 10/日
		// 31日目に大量購入するとレート推定は変わるが、0〜31日の消費は当時のレートのまま。
		const after = baseInput({ purchases: [...before.purchases, purchase(31, 3000)] });
		const at31 = estimate(before, day(31)).remaining!;
		expect(estimate(after, day(31)).remaining).toBeCloseTo(at31 + 3000, 10);
	});

	it('仮の値が無い初回区間は、最初に推定できたレートで消費する', () => {
		const input = baseInput({ purchases: [purchase(0, 400), purchase(40, 400), purchase(80, 400)] });
		// 0〜40日は始点でレート不明 → 40日時点のレート 10/日で埋める。80日: 400
		expect(estimate(input, day(80)).remaining).toBeCloseTo(400, 10);
	});

	// 近い購入はまとめるので、47 分の区間は観測にならない(ADR 0001 改訂)。
	it('1 日未満の購入区間はレートにほぼ影響しない', () => {
		const base = [purchase(0, 300), purchase(30, 300)];
		const sameDay: Purchase = { ...purchase(30, 50, 'same'), purchasedAt: day(30) - 47 * 60 * 1000 };
		const withSameDay = baseInput({ purchases: [...base, sameDay] });
		// 47分前の 50 は「一瞬で 50 消費」の観測にならない。残る区間は 0→(30日−47分) の 300 だけ。
		expect(consumptionRatePerDay(withSameDay)).toBeCloseTo(300 / (30 - 47 / 1440), 1);
	});
});

describe('estimate: 実データ(トイレットペーパー)', () => {
	const jst = (s: string) => Date.parse(`${s}+09:00`);
	const p = (s: string, volume: number): Purchase => ({ ...purchase(0, volume, s), purchasedAt: jst(s) });
	const a = (s: string, remaining: number): RemainingAdjustment => ({ ...adjust(0, remaining, s), at: jst(s) });
	const now = jst('2026-11-13T00:41');
	const fixture = (extra: Purchase[] = []) =>
		baseInput({
			provisionalDaysToDeplete: 7,
			purchases: [
				p('2026-07-28T22:48', 1),
				p('2026-07-28T23:35', 4),
				p('2026-08-18T00:00', 8),
				p('2026-09-27T23:08', 8),
				p('2026-11-12T00:00', 8),
				...extra
			],
			adjustments: [
				a('2026-07-30T00:00', 4),
				a('2026-08-05T00:00', 3),
				a('2026-08-10T00:00', 2),
				a('2026-08-14T00:00', 1),
				a('2026-09-04T00:00', 5)
			]
		});

	it('残量は約 7.8、レートは約 0.187', () => {
		const e = estimate(fixture(), now);
		expect(Math.abs(e.remaining! - 7.8)).toBeLessThanOrEqual(0.3);
		expect(e.ratePerDay).toBeCloseTo(0.187, 2);
	});

	it('1.05 日後の買い足しでレートが跳ねず、枯渇予想が 70 日以上先になる', () => {
		const later = jst('2026-11-13T01:16');
		const e = estimate(fixture([p('2026-11-13T01:16', 8)]), later);
		expect(Math.abs(e.remaining! - 15.8)).toBeLessThanOrEqual(0.3);
		// 買い足しは前の購入にまとまるので、買い足す前のレートとほぼ同じ。
		expect(Math.abs(e.ratePerDay! - estimate(fixture(), now).ratePerDay!)).toBeLessThanOrEqual(0.01);
		expect((e.depletionAt! - later) / MS_PER_DAY).toBeGreaterThanOrEqual(70);
	});

	it('今 8 個買うと残量がほぼそのまま 8 増える(約 15.8)', () => {
		const e = estimate(fixture([p('2026-11-13T00:41', 8)]), now);
		expect(Math.abs(e.remaining! - 15.8)).toBeLessThanOrEqual(0.3);
		expect(e.remaining).toBeCloseTo(estimate(fixture(), now).remaining! + 8, 10);
	});
});

describe('projectedDepletionAt: 定期便込みの枯渇予想', () => {
	it('定期便が無ければ now + 残量 ÷ レート', () => {
		expect(projectedDepletionAt(100, 10, [], day(0))).toBe(day(10));
	});

	it('0 になる時刻ちょうどに届く配送は間に合ったとみなす', () => {
		const subs = [{ nextDeliveryAt: day(10), intervalDays: 0, volume: 50 }];
		expect(projectedDepletionAt(100, 10, subs, day(0))).toBe(day(15));
	});

	it('遅延生成がまだの過去の予定日は、今届くものとして扱う', () => {
		const subs = [{ nextDeliveryAt: day(-3), intervalDays: 0, volume: 50 }];
		expect(projectedDepletionAt(0, 10, subs, day(0))).toBe(day(5));
	});

	it('複数の定期便の配送を時刻順に足す', () => {
		const subs = [
			{ nextDeliveryAt: day(8), intervalDays: 0, volume: 30 },
			{ nextDeliveryAt: day(5), intervalDays: 0, volume: 20 }
		];
		// 100 → 5日 50+20=70 → 8日 40+30=70 → 15日に 0
		expect(projectedDepletionAt(100, 10, subs, day(0))).toBeCloseTo(day(15), -1);
	});

	it('1 年以内に 0 にならなければ null', () => {
		const subs = [{ nextDeliveryAt: day(5), intervalDays: 7, volume: 100 }];
		expect(projectedDepletionAt(100, 10, subs, day(0))).toBeNull();
	});
});

describe('rateVariation: レートのばらつき', () => {
	it('観測が 1 つ以下なら既定値', () => {
		expect(rateVariation([])).toBe(CV_PRIOR);
		expect(rateVariation([{ days: 30, volume: 300 }])).toBe(CV_PRIOR);
	});

	it('仮の値の擬似観測は数えない', () => {
		const pool = [
			{ days: 5, volume: 300, prior: true },
			{ days: 30, volume: 300 }
		];
		expect(rateVariation(pool)).toBe(CV_PRIOR);
	});

	it('同じペースの観測が続くほど 0 へ近づき、ばらつくほど大きい', () => {
		const steady = Array.from({ length: 12 }, () => ({ days: 30, volume: 300 }));
		const noisy = Array.from({ length: 12 }, (_, i) => ({ days: i % 2 === 0 ? 20 : 40, volume: 300 }));
		expect(rateVariation(steady)).toBeLessThan(CV_PRIOR);
		expect(rateVariation(steady.slice(0, 3))).toBeGreaterThan(rateVariation(steady));
		expect(rateVariation(noisy)).toBeGreaterThan(CV_PRIOR);
	});

	it('上限は 1', () => {
		const wild = Array.from({ length: 12 }, (_, i) => ({ days: i % 2 === 0 ? 1 : 100, volume: 300 }));
		expect(rateVariation(wild)).toBe(1);
	});
});

describe('spreadDays: 合計の消費のばらつき', () => {
	it('1 区間以内は日数そのもの、その先は持続するずれと独立なばらつきの二乗和', () => {
		expect(spreadDays(20, 30)).toBe(20);
		expect(spreadDays(30, 30)).toBe(30); // 1 区間で連続
		// √(0.25·120² + 0.75·30·120)
		expect(spreadDays(120, 30)).toBeCloseTo(Math.sqrt(0.25 * 120 * 120 + 0.75 * 30 * 120), 10);
		// 十分先では持続するずれ(0.5·日数)が支配する
		expect(spreadDays(30000, 30) / 15000).toBeCloseTo(1, 2);
		expect(spreadDays(3000, null)).toBe(3000);
	});

	it('単調増加', () => {
		let prev = 0;
		for (let d = 1; d <= 1000; d += 7) {
			const g = spreadDays(d, 30);
			expect(g).toBeGreaterThan(prev);
			prev = g;
		}
	});
});

describe('予測の期間が長いときの余裕', () => {
	it('12 本まとめ買いでも、推奨日が何十日も前倒しにならない', () => {
		// 30 日ごとに 1 本を 12 回買ってきた品目が、最後に 12 本まとめ買い(約 1 年分)。
		const purchases = [...Array.from({ length: 12 }, (_, i) => purchase(i * 30, 1)), purchase(360, 12, 'bulk')];
		const e = estimate(baseInput({ purchases }), day(360));
		const lead = 7 * MS_PER_DAY;
		expect((e.depletionAt! - lead - e.recommendedPurchaseAt!) / MS_PER_DAY).toBeLessThan(40);
	});
});

describe('アンカーのまとめ方(ADR 0001 改訂)', () => {
	it('周期の短い品目でも、毎回の使い切りの記録がレートに効く', () => {
		// 10 日で使い切り、すぐ買う(真のレート 0.1)。仮の値 60 日(0.0167)は大きく外れている。
		const purchases = [0, 10, 20, 30, 40, 50, 60].map((d) => purchase(d, 1));
		const ranOutEvents = [10, 20, 30, 40, 50, 60].map((d) => ({ ...ranOut(d), at: day(d) + 3_600_000 }));
		// 使い切りを購入の 1 時間後に押しても、購入の前に読み替えられる。
		const rate = consumptionRatePerDay(baseInput({ purchases, ranOutEvents, provisionalDaysToDeplete: 60 }))!;
		expect(rate).toBeGreaterThan(0.09);
	});

	it('5 日で使い切り 5 日空けて買う人も、記録を重ねるほど在庫があるときのレート(0.2)に近づく', () => {
		// 仮の値 60 日(0.0167)は 12 倍外れている。仮の値は 2 週間分の観測として効くので、
		// 5 日周期の品目では数サイクル残る(仮の値の強さを一定にした代償)。
		const rateAfter = (cycles: number) => {
			const purchases = Array.from({ length: cycles + 1 }, (_, i) => purchase(i * 10, 1));
			const ranOutEvents = Array.from({ length: cycles }, (_, i) => ranOut(i * 10 + 5));
			return consumptionRatePerDay(baseInput({ purchases, ranOutEvents, provisionalDaysToDeplete: 60 }))!;
		};
		expect(rateAfter(5)).toBeGreaterThan(0.14);
		expect(rateAfter(10)).toBeGreaterThan(rateAfter(5));
		expect(rateAfter(10)).toBeGreaterThan(0.18);
	});
});

describe('「空になった」の読み替えは日付で区切る', () => {
	it('前日 0:00 の購入から 30 時間後に押しても、新品は残る', () => {
		// ローカル時刻の日付で区切るので、ローカルの 0:00 を基準にする。
		const local = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h).getTime();
		const p = (at: number, id: string): Purchase => ({ ...purchase(0, 1, id), purchasedAt: at });
		const purchases = [p(local(2026, 3, 1), 'a'), p(local(2026, 3, 31), 'b'), p(local(2026, 4, 30), 'c')];
		const ranOutEvents = [{ ...ranOut(0, 'r'), at: local(2026, 5, 1, 6) }];
		expect(effectiveRanOutAt(local(2026, 5, 1, 6), purchases)).toBe(local(2026, 4, 30) - 1);
		const walk = walkRemaining(baseInput({ purchases, ranOutEvents }), local(2026, 5, 1, 6))!;
		expect(walk.remaining).toBeGreaterThan(0.9);
		// 前々日の購入は対象外。
		expect(effectiveRanOutAt(local(2026, 5, 2, 6), purchases)).toBe(local(2026, 5, 2, 6));
	});
});

describe('残量補正の誤差', () => {
	it('目測の誤差による小さな負の区間は捨てず、高めに偏らない', () => {
		// 真のレート 0.2。12 個を 60 日ごとに購入し、10 日おきに ±1.5 個の誤差で補正する。
		// 区間の消費は 2 ± 3 なので負の区間ができる。誤差の符号を入れ替えた 2 通りの平均は、
		// 負の区間を残せばちょうど 0.2(捨てると高めに偏る)。
		const purchases = [0, 60, 120, 180].map((d) => purchase(d, 12));
		const truth = (t: number) => 12 - 0.2 * (t % 60);
		const days = [5, 15, 25, 35, 45, 65, 75, 85, 95, 105, 125, 135, 145, 155, 165];
		const rateWith = (sign: number) =>
			consumptionRatePerDay(
				baseInput({ purchases, adjustments: days.map((d, i) => adjust(d, truth(d) + sign * (i % 2 === 0 ? 1.5 : -1.5))) })
			)!;
		expect((rateWith(1) + rateWith(-1)) / 2).toBeCloseTo(0.2, 6);
	});
});

describe('購入しか記録していない期間の残量(ADR 0001 改訂の見直し 2)', () => {
	// 空になったら 1 個買う人(真の周期 30 日)。仮の値は 60 日と長めに外れている。
	const history = (n: number) => Array.from({ length: n }, (_, i) => purchase(i * 30, 1));

	it('仮 60 日・真 30 日・購入 10 件で、枯渇予想の遅れが 3 日以内', () => {
		const now = day(9 * 30); // 10 件目を買った直後
		const e = estimate(baseInput({ purchases: history(10), provisionalDaysToDeplete: 60 }), now);
		const trueDepletion = now + 30 * MS_PER_DAY;
		expect(Math.abs(e.depletionAt! - trueDepletion) / MS_PER_DAY).toBeLessThanOrEqual(3);
	});

	it('残量の上限は下げる向きにだけ働き、グラフの末尾も同じ値になる', () => {
		const input = baseInput({ purchases: history(10), provisionalDaysToDeplete: 60 });
		const now = day(9 * 30 + 10);
		const walk = walkRemaining(input, now)!;
		expect(walk.points[walk.points.length - 1]).toEqual({ t: now, remaining: walk.remaining });
		expect(walk.remaining).toBeCloseTo(1 - 10 / 30, 1);
	});

	it('上限を掛けてもグラフの現在に縦の段差を入れない(最後のイベントから滑らかにつなぐ)', () => {
		const input = baseInput({ purchases: history(10), provisionalDaysToDeplete: 60 });
		const now = day(9 * 30 + 10);
		const { points, remaining } = walkRemaining(input, now)!;
		expect(points.filter((pt) => pt.t === now)).toEqual([{ t: now, remaining }]);
		// 末尾の線分は最後の購入の直後から始まる。
		expect(points[points.length - 2].t).toBe(day(9 * 30));
	});

	it('まとめ買いは残量を削らない(買った分はそのまま残る)', () => {
		const purchases = [...history(6), purchase(150 + 1, 6, 'bulk')];
		const e = estimate(baseInput({ purchases }), day(152));
		// 150 日に 1 個、151 日に 6 個 → 2 日で 1/15 ほど使って約 6.93。
		expect(e.remaining).toBeCloseTo(7 - 2 / 30, 1);
	});

	it('使い切り・補正があれば上限を掛けない(実測の残量を上書きしない)', () => {
		const input = baseInput({
			purchases: [purchase(0, 1), purchase(30, 1), purchase(61, 1), purchase(91, 1), purchase(121, 1)],
			adjustments: [adjust(60, 5)]
		});
		// 60 日に 5、以後 1 個ずつ 3 回買い 1/30 で使う → 121 日に約 8 − 61/30 ≈ 5.97。
		expect(walkRemaining(input, day(121))!.remaining).toBeCloseTo(8 - 61 / 30, 1);
	});

	it('予備ありの補正のあと、定期便が 3 回届いても予備が残り、推奨日が近くに出ない', () => {
		// 1 本/30 日を使い、定期便も 30 日ごとに 1 本。300 日に「残り 2 本(予備 1 本)」と補正。
		const delivered = (d: number): Purchase => ({ ...purchase(d, 1, `s${d}`), source: 'subscription' });
		const purchases = Array.from({ length: 14 }, (_, i) => delivered(i * 30));
		const input = baseInput({
			purchases,
			adjustments: [adjust(300, 2)],
			subscriptions: [{ nextDeliveryAt: day(420), intervalDays: 30, volume: 1 }]
		});
		const e = estimate(input, day(390));
		expect(e.remaining!).toBeGreaterThan(1.8);
		expect(e.recommendedPurchaseAt === null || e.recommendedPurchaseAt > day(390 + 30)).toBe(true);
	});

	it('定期便の購入には「直前は空」の上限(直近の収支)を掛けない(在庫に関係なく届くので)', () => {
		// 同じ購入履歴(仮 60 日・真 30 日)。定期便でも、最初からたどり直す上限は効くが、
		// 直近の収支の上限は掛からないので、自分で買った場合より残量が少なくなることはない。
		const asSource = (source: Purchase['source']) =>
			estimate(
				baseInput({
					purchases: history(4).map((p) => ({ ...p, source })),
					provisionalDaysToDeplete: 60
				}),
				day(100)
			).remaining!;
		expect(asSource('subscription')).toBeGreaterThanOrEqual(asSource('manual'));
	});

	it('購入直後の残量は、買った量から今のレートで使った量を引いた値を下回らない', () => {
		// 仮 7 日・真 30 日(レートは高めに出る)。買った直後に、買った量より少なくならない。
		for (const n of [2, 3, 5]) {
			const purchases = history(n);
			const now = day((n - 1) * 30);
			const e = estimate(baseInput({ purchases, provisionalDaysToDeplete: 7 }), now);
			expect(e.remaining!).toBeGreaterThanOrEqual(1 - 1e-9);
			expect(e.depletionAt!).toBeGreaterThan(now);
		}
	});
});

describe('補正・定期便がある品目の残量(ADR 0001 改訂の見直し 4)', () => {
	const delay = (input: EstimateInput, now: number) =>
		(estimate(input, now).depletionAt! - (now + 30 * MS_PER_DAY)) / MS_PER_DAY;

	it('初回直後に補正を 1 回入れた品目でも、購入 10 回で枯渇予想の遅れが 3 日以内', () => {
		// 真 30 日・仮 60 日。0 日に 1 個買い、直後に「残り 1」と補正。以後 30 日ごとに 1 個。
		const purchases = Array.from({ length: 10 }, (_, i) => purchase(i * 30, 1));
		const input = baseInput({ purchases, adjustments: [adjust(0.01, 1)], provisionalDaysToDeplete: 60 });
		expect(Math.abs(delay(input, day(270)))).toBeLessThanOrEqual(3);
	});

	it('初回だけ手動、以後は定期便の品目でも、10 回で遅れが 3 日以内', () => {
		const purchases = Array.from({ length: 10 }, (_, i): Purchase => ({
			...purchase(i * 30, 1),
			source: i === 0 ? 'manual' : 'subscription'
		}));
		const input = baseInput({ purchases, provisionalDaysToDeplete: 60 });
		expect(Math.abs(delay(input, day(270)))).toBeLessThanOrEqual(3);
	});
});

describe('仮の値の強さは最大 1 区間分', () => {
	it('周期 5 日・仮 30 日でも、購入 6 件でほぼ真の値(0.2)', () => {
		const purchases = Array.from({ length: 6 }, (_, i) => purchase(i * 5, 1));
		const rate = consumptionRatePerDay(baseInput({ purchases, provisionalDaysToDeplete: 30 }))!;
		expect(rate).toBeGreaterThan(0.18);
	});
});
