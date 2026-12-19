import type {
	Purchase,
	RanOutEvent,
	RemainingAdjustment,
	StockItem,
	TrackingMode,
	UsageEvent
} from '#lib/types.js';

/** 1 日のミリ秒数。 */
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** 推定に必要な、ある品目のスナップショット。 */
export interface EstimateInput {
	/** 仮の値(初回内容量を約 N 日で使い切る)。null なら未設定。 */
	provisionalDaysToDeplete: number | null;
	/** 品目固有のリードタイム(日)。null なら既定値を使う。 */
	leadTimeDays: number | null;
	/** 全体既定のリードタイム(日)。 */
	defaultLeadTimeDays: number;
	/**
	 * アクティブ(一時停止でない)な定期便の配送予定。将来の残量に織り込み、
	 * 補充で足りる間は購入推奨を出さない(ADR 0001 改訂・ADR 0002 再改訂)。
	 */
	subscriptions: SubscriptionSchedule[];
	purchases: Purchase[];
	ranOutEvents: RanOutEvent[];
	adjustments: RemainingAdjustment[];
	/** 管理モード(ADR 0013)。省略時は推定モード。 */
	trackingMode?: TrackingMode;
	/** 使用イベント。手動モードでだけ残量から差し引く(推定モードでは無視)。省略時は空。 */
	usageEvents?: UsageEvent[];
}

/** 定期便の配送予定。 */
export interface SubscriptionSchedule {
	/** 次回配送日(epoch ミリ秒)。 */
	nextDeliveryAt: number;
	/** 配送間隔(日)。0 以下なら次回の 1 回だけとみなす。 */
	intervalDays: number;
	/** 1 回の総量(内容量 × 個数)。 */
	volume: number;
}

/** 推定結果。データ不足で決まらない項目は null。 */
export interface Estimate {
	/** 1 日あたりの消費量(volume/day)。推定不能なら null。 */
	ratePerDay: number | null;
	/** 現在の推定残量(単位量、0 以上)。null は推定不能。 */
	remaining: number | null;
	/** 表示用の残量。ウォーク方式で残量は 0 未満にならないため remaining と同値(互換のため残す)。 */
	remainingClamped: number | null;
	/** 枯渇予想日時(epoch ミリ秒)。既に枯渇なら残量が 0 になった時刻(now 以下)。null は推定不能。 */
	depletionAt: number | null;
	/**
	 * 購入推奨日時(epoch ミリ秒)。ばらつきの分だけ多めに消費すると見て、定期便込みに 0 になる時刻から
	 * リードタイムを引く。定期便で足りる場合や推定不能時は null。
	 */
	recommendedPurchaseAt: number | null;
}

/**
 * 消費レート推定の recency 減衰の半減期(サイクル数)。
 * 「H サイクル前の観測は重みが半分」。∞ にすると等重み(=素朴な長期平均)に一致する。
 * 3 は、生活の変化への追従とノイズ耐性のバランスが最も良い点(ADR 0001 のプロトタイプで確認)。
 */
export const RATE_HALFLIFE_CYCLES = 3;

/**
 * 購入区間の品質重み(アンカー区間 = 1 に対する相対値)。
 * アンカー区間(使い切り・残量補正の間)は実測にもとづく消費のサンプルなので重み 1、購入間隔は
 * 「買った分が次までに使い切られた」という定常近似にすぎないため 0.5(=半分の信頼度)。
 */
export const PURCHASE_QUALITY = 0.5;

/**
 * 近い購入(アンカー)をまとめる閾値の、1 つ前の区間の長さに対する割合(ADR 0001 改訂)。
 * 前の区間の 1/4 より早く次が来たら、別の区間にせず前とまとめる。
 */
export const MERGE_FRACTION = 0.25;

/**
 * 最初の区間(1 つ前の区間が無い)でまとめる閾値の上限(日)。仮の値があれば 仮の日数 × MERGE_FRACTION、
 * ただしこの値を超えない。仮の値が長すぎても、本物の最初の観測をまとめて消さないため。
 */
export const MERGE_FALLBACK_DAYS = 7;

/**
 * 仮の値の擬似観測の長さ(日)。仮の値のレート(初回の量 ÷ 仮の日数)で、この日数ぶんの観測とみなす。
 * 比の推定では観測の重みが日数に比例するので、仮の日数をそのまま使うと、長い仮の値ほど強く効いてしまう。
 * 長さを固定して、仮の値の強さを品目によらず一定(2 週間分の観測)にする。仮の日数がこれより短ければそちら。
 */
export const PRIOR_DAYS = 14;

/**
 * 残量補正の区間で、消費が負になっても観測に使う範囲(典型的な 1 回の購入量に対する割合)。
 * 目測の誤差による小さな負は捨てると高めに偏るので残し、これより大きな負(購入の記録漏れなど)は捨てる。
 */
export const ADJUSTMENT_NOISE_FRACTION = 0.5;

/** 定期便込みの枯渇予想を探す範囲(日)。この間に 0 にならなければ、定期便で足りるとみなす。 */
export const SUBSCRIPTION_HORIZON_DAYS = 365;

/** 定期便 1 件あたりに織り込む配送の上限(間隔が極端に短い定期便での暴走を防ぐ)。 */
const MAX_PROJECTED_DELIVERIES = 1000;

/** 購入推奨の余裕の強さ(片側 90% の標準正規分位点)。消費が速くても 9 割は間に合う。 */
export const SAFETY_Z = 1.2816;

/** 消費レートの変動係数の既定値。履歴が少ないうちはこの値へ縮める。 */
export const CV_PRIOR = 0.2;

/** CV_PRIOR の重み(観測何個分か)。 */
export const CV_PRIOR_WEIGHT = 2;

/**
 * レートのばらつきのうち、持続するずれ(生活の変化など、期間が長くても縮まない成分)の割合 ρ。
 * 残り 1 − ρ² は区間ごとに独立なばらつきで、期間が長いほど相対的に小さくなる。spreadDays で使う。
 */
export const PERSISTENT_SPREAD_FRACTION = 0.5;

/**
 * 購入しか記録していない期間の残量に上限を掛けるとき、さかのぼる(まとめた後の)購入の回数。
 * 直近この回数分の「買った量 − 今のレートで使った量」を残量の上限にする。
 */
export const BALANCE_PURCHASES = 3;

/** 1 区間(前の基準から次の基準まで)の観測: その間に消費した量・経過日数・信頼度。 */
export interface RateInterval {
	days: number;
	volume: number;
	/** 信頼度(省略時 1)。アンカー区間 = 1、購入区間 = PURCHASE_QUALITY。 */
	quality?: number;
	/** 仮の値による擬似観測か(ばらつきの計算からは除く)。 */
	prior?: boolean;
}

/** 区間ごとの recency 減衰 w = 0.5^(何区間前か / halfLifeCycles)。最新区間が 1。 */
function decayWeights(count: number, halfLifeCycles: number): number[] {
	return Array.from({ length: count }, (_, i) =>
		halfLifeCycles === Infinity ? 1 : Math.pow(0.5, (count - 1 - i) / halfLifeCycles)
	);
}

/**
 * 区間列(古い順)から、直近ほど重い指数減衰 × 区間の信頼度で加重した消費レート(volume/日)を求める。
 *   rate = Σ qᵢ·wᵢ·volumeᵢ / Σ qᵢ·wᵢ·daysᵢ,  wᵢ = 0.5^(何区間前か / halfLifeCycles), qᵢ = quality
 * 最新区間を age 0 とする。halfLifeCycles = Infinity かつ quality 一律なら素朴な長期平均に一致。
 * 加重期間・加重消費量がともに正のときだけ値を返し、そうでなければ null。
 */
export function weightedRatePerDay(intervals: RateInterval[], halfLifeCycles: number): number | null {
	const w = decayWeights(intervals.length, halfLifeCycles);
	let weightedVolume = 0;
	let weightedDays = 0;
	intervals.forEach((x, i) => {
		const wq = w[i] * (x.quality ?? 1);
		weightedVolume += wq * x.volume;
		weightedDays += wq * x.days;
	});
	if (weightedDays <= 0 || weightedVolume <= 0) return null;
	return weightedVolume / weightedDays;
}

/**
 * 時刻順の列で、まとまりの先頭からの間隔が「1 つ前の区間の長さ × MERGE_FRACTION」未満の要素を
 * 前とまとめる。最初の区間では fallbackDays を閾値にする。まとめ方は combine(前, 後) が決める。
 *
 * 間隔は、combine が残した要素の時刻ではなく、まとまりの先頭の時刻から測る。後の要素を残す
 * まとめ方(アンカー)でも、短い周期の記録がまとまり続けて全部消える、ということが起きない。
 */
export function mergeClose<T extends { at: number }>(
	itemsAsc: T[],
	fallbackDays: number,
	combine: (prev: T, next: T) => T
): T[] {
	const out: T[] = [];
	let prevLen: number | null = null;
	let groupStart = 0;
	for (const x of itemsAsc) {
		const last = out[out.length - 1];
		if (last === undefined) {
			out.push(x);
			groupStart = x.at;
			continue;
		}
		const gap = (x.at - groupStart) / MS_PER_DAY;
		const threshold = prevLen !== null ? MERGE_FRACTION * prevLen : fallbackDays;
		if (gap < threshold) {
			out[out.length - 1] = combine(last, x);
		} else {
			out.push(x);
			prevLen = gap;
			groupStart = x.at;
		}
	}
	return out;
}

interface PurchaseEvent {
	at: number;
	volume: number;
}

/** 同一時刻の購入をまとめる(購入間隔の分解でゼロ幅区間を作らないため)。 */
function coalescePurchasesByTime(purchasesAsc: Purchase[]): PurchaseEvent[] {
	const byTime = new Map<number, number>();
	for (const p of purchasesAsc) {
		byTime.set(p.purchasedAt, (byTime.get(p.purchasedAt) ?? 0) + p.volume);
	}
	return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([at, volume]) => ({ at, volume }));
}

/** 近い購入を前の購入へまとめる(量を足し、時刻は前のまま)。 */
function mergePurchases(eventsAsc: PurchaseEvent[], fallbackDays: number): PurchaseEvent[] {
	return mergeClose(eventsAsc, fallbackDays, (a, b) => ({ at: a.at, volume: a.volume + b.volume }));
}

/**
 * 時刻順の購入イベント列から購入区間の観測を作る。
 * 区間 i の消費 ≈ その区間の始点で買った量(最新購入分は未消費なので区間の元にしない)。
 */
function purchaseIntervals(events: PurchaseEvent[], quality: number): RateInterval[] {
	const intervals: RateInterval[] = [];
	for (let i = 0; i < events.length - 1; i++) {
		const days = (events[i + 1].at - events[i].at) / MS_PER_DAY;
		if (days <= 0) continue;
		intervals.push({ days, volume: events[i].volume, quality });
	}
	return intervals;
}

/** アンカー: その時点の残量が分かっている点(使い切り = 0、残量補正 = 実測値)。 */
interface Anchor {
	at: number;
	value: number;
}

/** 使い切りの読み替えの窓の始まり: 押した日の前日 0:00(ローカル時刻)。 */
export function ranOutReorderWindowStart(at: number): number {
	const d = new Date(at);
	d.setHours(0, 0, 0, 0);
	d.setDate(d.getDate() - 1);
	return d.getTime();
}

/**
 * 使い切りの実効時刻。押した日の前日 0:00 以降(押した時刻まで、同時刻を含む)に購入があれば、
 * その中で最も早い購入の 1 ミリ秒前に起きたとみなす(ADR 0001 改訂)。
 * 過去の日付の購入は 0:00 で記録されるため、時間の長さでなく日付で区切る(最大 48 時間)。
 */
export function effectiveRanOutAt(at: number, purchases: Purchase[]): number {
	const windowStart = ranOutReorderWindowStart(at);
	let earliest = Infinity;
	for (const p of purchases) {
		if (p.purchasedAt <= at && p.purchasedAt >= windowStart) {
			earliest = Math.min(earliest, p.purchasedAt);
		}
	}
	return earliest === Infinity ? at : earliest - 1;
}

/**
 * 使い切りの時刻を実効時刻に読み替えた入力を返す。冪等ではないので、公開関数の入口で 1 回だけ通す。
 */
function withEffectiveRanOuts(input: EstimateInput): EstimateInput {
	return {
		...input,
		ranOutEvents: input.ranOutEvents.map((e) => ({ ...e, at: effectiveRanOutAt(e.at, input.purchases) }))
	};
}

/** now 以前のイベントだけに絞った入力(未来の日付のイベントは推定に使わない)。 */
function pastOnly(input: EstimateInput, now: number): EstimateInput {
	return {
		...input,
		purchases: input.purchases.filter((p) => p.purchasedAt <= now),
		ranOutEvents: input.ranOutEvents.filter((e) => e.at <= now),
		adjustments: input.adjustments.filter((a) => a.at <= now),
		usageEvents: (input.usageEvents ?? []).filter((u) => u.at <= now)
	};
}

/**
 * 仮の値の擬似観測。レートは 初回の量 ÷ 仮の日数 のまま、長さを PRIOR_DAYS に固定する
 * (ガンマ事前分布 rate ~ Γ(r_prov·τ, τ) に相当)。仮の値が無ければ空。
 */
function priorObservation(input: EstimateInput, purchasesAsc: Purchase[]): RateInterval[] {
	const provisional = input.provisionalDaysToDeplete;
	const first = purchasesAsc[0];
	if (provisional === null || provisional <= 0 || first === undefined || first.volume <= 0) return [];
	const days = Math.min(provisional, PRIOR_DAYS);
	return [{ days, volume: (first.volume * days) / provisional, prior: true }];
}

/** 典型的な 1 回の購入量(中央値)。購入が無ければ 0。 */
function typicalPurchaseVolume(purchases: Purchase[]): number {
	const v = purchases.map((p) => p.volume).sort((a, b) => a - b);
	if (v.length === 0) return 0;
	const mid = Math.floor(v.length / 2);
	return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * 隣り合うアンカーの区間から消費の観測を作る。
 * 消費量 = 始点の残量 + (始点, 終点] の購入 − 終点の残量。日数は、始点が 0 なら区間内で最初に買った
 * 時刻から(空のあいだを数えない)、それ以外は始点から。
 * 始点 0 で購入の無い区間は除く。消費が負の区間は、目測の誤差の範囲(典型的な購入量 ×
 * ADJUSTMENT_NOISE_FRACTION)なら残し(捨てると高めに偏る)、それより大きければ購入の記録漏れとみなして除く。
 */
function anchorIntervals(anchorsAsc: Anchor[], purchasesAsc: Purchase[]): RateInterval[] {
	const noise = ADJUSTMENT_NOISE_FRACTION * typicalPurchaseVolume(purchasesAsc);
	const intervals: RateInterval[] = [];
	for (let i = 1; i < anchorsAsc.length; i++) {
		const lo = anchorsAsc[i - 1];
		const hi = anchorsAsc[i];
		const inside = purchasesAsc.filter((p) => p.purchasedAt > lo.at && p.purchasedAt <= hi.at);
		const bought = inside.reduce((sum, p) => sum + p.volume, 0);
		const volume = lo.value + bought - hi.value;
		let start = lo.at;
		if (lo.value <= 0) {
			if (inside.length === 0) continue;
			start = inside[0].purchasedAt;
		}
		const days = (hi.at - start) / MS_PER_DAY;
		if (days <= 0 || volume < -noise) continue;
		intervals.push({ days, volume, quality: 1 });
	}
	return intervals;
}

/**
 * レート推定に使う観測のプール(古い順)。使い切りの時刻は読み替え済みであること。
 *
 * ADR 0001 改訂:
 *  - アンカー(使い切り・残量補正)の区間が 1 つ以上あれば、
 *    [仮の値] + 最初のアンカーより前の購入区間 + アンカー区間 + 最後のアンカーより後の購入区間。
 *    購入区間の信頼度は PURCHASE_QUALITY。時間的に重ならないので同じ期間を二重に数えない。
 *  - 無ければ [仮の値] + 購入区間(信頼度 1)。
 *  購入・アンカーとも、近いものは mergeClose でまとめてから区間にする。
 */
function ratePool(input: EstimateInput): { pool: RateInterval[]; fallback: RateInterval[] } {
	const purchases = [...input.purchases].sort((a, b) => a.purchasedAt - b.purchasedAt);
	const prior = priorObservation(input, purchases);
	const fallbackDays = firstMergeDays(input);
	const events = coalescePurchasesByTime(purchases);

	// 購入区間だけのプール(アンカー区間が無いとき・使えないときの受け皿)。
	const fallback = capPrior([...prior, ...purchaseIntervals(mergePurchases(events, fallbackDays), 1)]);

	// 同時刻は使い切り → 補正の順(ウォークでも補正が後に勝つ)。
	const anchors = mergeClose(
		[
			...input.ranOutEvents.map((e) => ({ at: e.at, value: 0, order: 0 })),
			...input.adjustments.map((a) => ({ at: a.at, value: Math.max(0, a.remaining), order: 1 }))
		].sort((a, b) => a.at - b.at || a.order - b.order),
		fallbackDays,
		(_prev, next) => next
	);
	const anchored = anchorIntervals(anchors, purchases);
	if (anchored.length === 0) return { pool: fallback, fallback };

	const first = anchors[0].at;
	const last = anchors[anchors.length - 1].at;
	const head = mergePurchases(events.filter((e) => e.at < first), fallbackDays);
	const tail = mergePurchases(events.filter((e) => e.at > last), fallbackDays);
	const pool = capPrior([
		...prior,
		...purchaseIntervals(head, PURCHASE_QUALITY),
		...anchored,
		...purchaseIntervals(tail, PURCHASE_QUALITY)
	]);
	return { pool, fallback };
}

/**
 * 観測があれば、仮の値の擬似観測の長さを観測区間の典型的な長さまで縮める(強さを最大 1 区間分にする)。
 * 短い周期の品目で、外れた仮の値が何サイクルも残らないようにする。レートは仮の値のまま。
 */
function capPrior(pool: RateInterval[]): RateInterval[] {
	// 観測が 1 区間だけなら縮めない(早買いと本当に速い消費を区別できないので、仮の値で受け止める)。
	if (pool.filter((x) => !x.prior).length < 2) return pool;
	const typical = typicalIntervalDays(pool);
	if (typical === null) return pool;
	return pool.map((x) =>
		x.prior && x.days > typical ? { ...x, days: typical, volume: (x.volume * typical) / x.days } : x
	);
}

/** 最初の区間でまとめる閾値(日)。 */
function firstMergeDays(input: EstimateInput): number {
	const provisional = input.provisionalDaysToDeplete;
	return provisional !== null && provisional > 0
		? Math.min(MERGE_FRACTION * provisional, MERGE_FALLBACK_DAYS)
		: MERGE_FALLBACK_DAYS;
}

/**
 * 購入しか記録していない品目の残量の上限(ADR 0001 改訂の見直し 2・3)。
 * 購入を(レート推定と同じく)まとめ、直近 BALANCE_PURCHASES 回の購入を、最初の購入の直前は空だったと
 * みなして今のレートでたどり直した残量(途中も 0 で止める)。購入間隔からレートを出すときと同じ仮定。
 * ウォークは遡らないので、初期のレートの誤差が「実在しない在庫」として残り続ける。この上限で、それを
 * 直近の収支に合わせて消す。
 *
 * 「買う直前は空」と言えない場合は掛けない(null):
 *  - 使い切り・残量補正(アンカー)がある。実測の残量を、購入の仮定で上書きしない。
 *  - たどり直す期間に定期便の購入がある。定期便は在庫に関係なく届く。
 *  - まとめた後の購入が 2 回未満。
 */
function balanceCap(input: EstimateInput, rate: number, now: number): { remaining: number; emptyAt: number | null } | null {
	if (rate <= 0) return null;
	if (input.ranOutEvents.length > 0 || input.adjustments.length > 0) return null;
	const purchases = [...input.purchases].sort((a, b) => a.purchasedAt - b.purchasedAt);
	const events = mergePurchases(coalescePurchasesByTime(purchases), firstMergeDays(input));
	if (events.length < 2) return null;
	const recent = events.slice(-BALANCE_PURCHASES);
	const start = recent[0].at;
	if (purchases.some((p) => p.purchasedAt >= start && p.source === 'subscription')) return null;

	let remaining = 0;
	let t = start;
	for (const e of recent) {
		remaining = Math.max(0, remaining - (rate * (e.at - t)) / MS_PER_DAY) + e.volume;
		t = e.at;
	}
	const emptyAt = t + (remaining / rate) * MS_PER_DAY;
	remaining = Math.max(0, remaining - (rate * (now - t)) / MS_PER_DAY);
	return { remaining, emptyAt: remaining > 0 ? null : emptyAt };
}

/**
 * 最後のアンカー(無ければ最初の購入の直前を 0)から、その後の購入を今のレートで 0 で止めながら
 * たどり直した残量(ADR 0001 改訂の見直し 4)。アンカーの値をそのまま起点にするので、予備の情報は残る。
 * 定期便の購入も、届いた量として足すだけで「直前は空」とは仮定しない。購入もアンカーも無ければ null。
 */
function replayFromAnchor(
	input: EstimateInput,
	rate: number,
	now: number
): { remaining: number; emptyAt: number | null } | null {
	if (rate <= 0) return null;
	// 同時刻は使い切り → 補正の順(ウォークと同じく補正が後に勝つ)。
	const anchors = [
		...input.ranOutEvents.map((e) => ({ at: e.at, value: 0, order: 0 })),
		...input.adjustments.map((a) => ({ at: a.at, value: Math.max(0, a.remaining), order: 1 }))
	].sort((a, b) => a.at - b.at || a.order - b.order);
	const anchor = anchors[anchors.length - 1];
	const purchases = [...input.purchases].sort((a, b) => a.purchasedAt - b.purchasedAt);
	const after = anchor ? purchases.filter((p) => p.purchasedAt > anchor.at) : purchases;
	if (!anchor && after.length === 0) return null;

	let remaining = anchor ? anchor.value : 0;
	let t = anchor ? anchor.at : after[0].purchasedAt;
	let emptyAt: number | null = remaining > 0 ? null : t;
	const consume = (until: number) => {
		if (remaining > 0) {
			const empty = t + (remaining / rate) * MS_PER_DAY;
			if (empty <= until) {
				remaining = 0;
				emptyAt = empty;
			} else {
				remaining -= (rate * (until - t)) / MS_PER_DAY;
			}
		}
		t = until;
	};
	for (const p of after) {
		consume(p.purchasedAt);
		remaining += p.volume;
		if (remaining > 0) emptyAt = null;
	}
	consume(now);
	return { remaining, emptyAt: remaining > 0 ? null : emptyAt };
}

/** 読み替え済みの入力から、レートとその推定に使ったプールを求める(内部用)。 */
function rateWithPool(input: EstimateInput): { rate: number | null; pool: RateInterval[] } {
	const { pool, fallback } = ratePool(input);
	const rate = weightedRatePerDay(pool, RATE_HALFLIFE_CYCLES);
	if (rate !== null) return { rate, pool };
	return { rate: weightedRatePerDay(fallback, RATE_HALFLIFE_CYCLES), pool: fallback };
}

/** 読み替え済みの入力からレートを求める(内部用)。 */
function rateOf(input: EstimateInput): number | null {
	return rateWithPool(input).rate;
}

/**
 * 観測区間ごとのレートのばらつき(変動係数)。ADR 0001 改訂。
 *  - rᵢ = 量ᵢ / 日数ᵢ を、重み ωᵢ = wᵢ·qᵢ·日数ᵢ で平均したまわりの分散 s²(Σω で割る)と、
 *    有効サンプル数 n = (Σω)² / Σω²。不偏な分散は n/(n − 1)·s² なので、その (n − 1) 個分として
 *    cv² = (n·s²/r̄² + K·CV_PRIOR²) / ((n − 1) + K)。観測が 1 つ以下なら CV_PRIOR。上限 1。
 * 仮の値の擬似観測は観測ではないので含めない。
 */
export function rateVariation(pool: RateInterval[], halfLifeCycles = RATE_HALFLIFE_CYCLES): number {
	const w = decayWeights(pool.length, halfLifeCycles);
	const obs = pool
		.map((x, i) => ({ r: x.volume / x.days, omega: w[i] * (x.quality ?? 1) * x.days, prior: x.prior }))
		.filter((x) => !x.prior && x.omega > 0 && Number.isFinite(x.r));
	const total = obs.reduce((s, x) => s + x.omega, 0);
	if (obs.length < 2 || total <= 0) return CV_PRIOR;
	const mean = obs.reduce((s, x) => s + x.omega * x.r, 0) / total;
	if (mean <= 0) return CV_PRIOR;
	const variance = obs.reduce((s, x) => s + x.omega * (x.r - mean) ** 2, 0) / total;
	const n = total ** 2 / obs.reduce((s, x) => s + x.omega ** 2, 0);
	const dof = Math.max(0, n - 1);
	const cv2 = (n * (variance / mean ** 2) + CV_PRIOR_WEIGHT * CV_PRIOR ** 2) / (dof + CV_PRIOR_WEIGHT);
	return Math.min(1, Math.sqrt(cv2));
}

/** 観測区間の典型的な長さ(日)。recency 減衰 × 信頼度で加重した平均。観測が無ければ null。 */
export function typicalIntervalDays(pool: RateInterval[], halfLifeCycles = RATE_HALFLIFE_CYCLES): number | null {
	const w = decayWeights(pool.length, halfLifeCycles);
	let sw = 0;
	let sd = 0;
	pool.forEach((x, i) => {
		if (x.prior) return;
		const wq = w[i] * (x.quality ?? 1);
		sw += wq;
		sd += wq * x.days;
	});
	return sw > 0 ? sd / sw : null;
}

/**
 * days 日先までの合計の消費のばらつきを、「1 区間のばらつき × 何日分か」で表した日数 g(days)。
 * 合計の消費の標準偏差 ≈ cv·r̂·g(days)。
 *  - 1 区間(intervalDays)以内なら days そのもの(1 区間ぶんのばらつきがそのまま効く)。
 *  - それより先は、持続するずれ(割合 ρ、日数に比例)と、区間ごとに独立なばらつき(√ で伸びる)の
 *    二乗和: √(ρ²·days² + (1 − ρ²)·intervalDays·days)。1 区間のところで days と一致して連続、単調増加。
 *  - 区間の長さが分からなければ days のまま(縮めない)。
 */
export function spreadDays(days: number, intervalDays: number | null): number {
	if (intervalDays === null || intervalDays <= 0 || days <= intervalDays) return days;
	const rho2 = PERSISTENT_SPREAD_FRACTION ** 2;
	return Math.sqrt(rho2 * days * days + (1 - rho2) * intervalDays * days);
}

/**
 * 定期便の配送を加えながら残量を減らし、最初に 0 になる時刻を返す(ADR 0001 改訂)。
 * consumption はレート(volume/日、線形に減る)か、now からの日数 → それまでの合計の消費量(単調増加)。
 * 定期便があって SUBSCRIPTION_HORIZON_DAYS 以内に 0 にならなければ null(定期便で足りる)。
 * 配送が 0 になる時刻ちょうどに届く場合は、間に合ったとみなす。
 * 予定日を過ぎた(遅延生成がまだの)配送は、今届くものとして扱う。
 */
export function projectedDepletionAt(
	remaining: number,
	consumption: number | ((days: number) => number),
	subscriptions: SubscriptionSchedule[],
	now: number
): number | null {
	const consumed = typeof consumption === 'number' ? (d: number) => consumption * d : consumption;
	// [lo, hi] 日の間で stock − consumed が 0 になる日。線形なら式で、そうでなければ二分法で求める。
	const solve = (stock: number, lo: number, hi: number): number => {
		if (typeof consumption === 'number') return stock / consumption;
		for (let i = 0; i < 100; i++) {
			const mid = (lo + hi) / 2;
			if (stock - consumed(mid) > 0) lo = mid;
			else hi = mid;
		}
		return hi;
	};
	const at = (days: number) => now + days * MS_PER_DAY;

	if (subscriptions.length === 0) {
		if (remaining <= 0) return now;
		if (typeof consumption === 'number') return consumption > 0 ? at(remaining / consumption) : null;
		let hi = 1;
		while (remaining - consumed(hi) > 0) {
			hi *= 2;
			if (hi > 1e6) return null;
		}
		return at(solve(remaining, 0, hi));
	}

	const horizonDays = SUBSCRIPTION_HORIZON_DAYS;
	const deliveries: { days: number; volume: number }[] = [];
	for (const s of subscriptions) {
		const step = s.intervalDays * MS_PER_DAY;
		for (let t = s.nextDeliveryAt, n = 0; t <= at(horizonDays) && n < MAX_PROJECTED_DELIVERIES; t += step, n++) {
			deliveries.push({ days: Math.max(0, (t - now) / MS_PER_DAY), volume: s.volume });
			if (step <= 0) break;
		}
	}
	deliveries.sort((a, b) => a.days - b.days);

	// stock = 今の残量 + それまでに届いた量。消費は now からの合計で比べる。
	let stock = remaining;
	let lo = 0;
	for (const d of deliveries) {
		if (stock - consumed(d.days) < 0) return at(solve(stock, lo, d.days));
		stock += d.volume;
		lo = d.days;
	}
	if (stock - consumed(horizonDays) > 0) return null;
	return at(solve(stock, lo, horizonDays));
}

/**
 * 消費レート(volume/day)を推定する(ADR 0001 とその改訂)。
 *
 * 観測のプール(ratePool)を、直近ほど重い指数減衰 × 区間の信頼度で加重平均する。
 * アンカー(使い切り・残量補正)の区間があればそれを主に、前後の購入区間を半分の信頼度で足す。
 * 無ければ購入区間だけ。仮の値は常に最古の擬似観測として入り、データが増えるほど薄まる。
 * どの観測も無ければ null。
 */
export function consumptionRatePerDay(input: EstimateInput): number | null {
	return rateOf(withEffectiveRanOuts(input));
}

/** 残量推移の 1 点。 */
export interface TrajectoryPoint {
	t: number;
	remaining: number;
}

/** 残量ウォークの結果。 */
export interface RemainingWalk {
	/** グラフ用の推移(各イベントの直前・直後、0 到達点、now)。 */
	points: TrajectoryPoint[];
	/** now 時点の残量(0 以上)。 */
	remaining: number;
	/** 残量が 0 になった時刻。現在 0 でなければ null。 */
	emptyAt: number | null;
}

type WalkEvent =
	| { t: number; kind: 'add'; amount: number }
	| { t: number; kind: 'sub'; amount: number }
	| { t: number; kind: 'set'; value: number };

/** 同時刻のイベントの処理順: add → sub → set。 */
const KIND_ORDER: Record<WalkEvent['kind'], number> = { add: 0, sub: 1, set: 2 };

/**
 * イベント(購入・使い切り・残量補正)を時系列にたどって残量を求める(ADR 0001 再々改訂)。
 *
 * - 区間 [tᵢ, tᵢ₊₁] は「tᵢ 時点で確定していた購入・使い切り・補正だけから推定したレート」で消費する。
 *   後から入ったイベントが、終わった区間の消費を書き換えない(遡及適用しない)。
 *   例外として、始点でレートが出せない区間(仮の値なしの初回区間など)は最初に推定できたレートで埋める。
 *   消費 0 にすると、補正するまで初回購入分が丸ごと残り続けるため。
 * - 購入は加算、使い切りは 0、残量補正は実測値に置き換える。同時刻は add → sub → set の順。
 * - 手動モード(ADR 0013)ではレートを常に 0 とし(時間経過で減らない)、使用イベントを減算する。
 *   推定モードでは使用イベントを無視する。
 * - 区間の途中で 0 に達したらそこで消費を止め、その時刻を emptyAt に記録する。
 * - now より後のイベントは無視し、最後のイベントから now までも同じルールで消費する。
 * - 使い切りは、直前に記録した購入より前に起きたものとして扱う(effectiveRanOutAt)。
 */
export function walkRemaining(input: EstimateInput, now: number): RemainingWalk | null {
	return walk(withEffectiveRanOuts(pastOnly(input, now)), now);
}

/** 読み替え済み・now 以前に絞った入力でのウォーク(内部用)。 */
function walk(input: EstimateInput, now: number): RemainingWalk | null {
	const manual = input.trackingMode === 'manual';
	const events: WalkEvent[] = [
		...input.purchases.map((p) => ({ t: p.purchasedAt, kind: 'add' as const, amount: p.volume })),
		...input.ranOutEvents.map((e) => ({ t: e.at, kind: 'set' as const, value: 0 })),
		...input.adjustments.map((a) => ({ t: a.at, kind: 'set' as const, value: a.remaining })),
		...(manual ? (input.usageEvents ?? []) : []).map((u) => ({ t: u.at, kind: 'sub' as const, amount: u.volume }))
	].filter((e) => e.t <= now);
	if (events.length === 0) return null;

	events.sort((a, b) => a.t - b.t || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

	// 各イベント直後に始まる区間のレート(その時点までに確定している購入・使い切り・補正だけから推定)。
	// 手動モードは時間経過で消費しないので常に 0。
	const rates = events.map((ev) =>
		manual
			? 0
			: rateOf({
					...input,
					purchases: input.purchases.filter((p) => p.purchasedAt <= ev.t),
					ranOutEvents: input.ranOutEvents.filter((e) => e.at <= ev.t),
					adjustments: input.adjustments.filter((a) => a.at <= ev.t)
				})
	);
	const firstKnownRate = rates.find((r) => r !== null) ?? 0;

	const points: TrajectoryPoint[] = [];
	let remaining = 0;
	let emptyAt: number | null = null;
	let rate = 0;
	let lastT = events[0].t;

	const consumeUntil = (t: number) => {
		if (remaining > 0 && rate > 0) {
			const emptyT = lastT + (remaining / rate) * MS_PER_DAY;
			if (emptyT <= t) {
				remaining = 0;
				emptyAt = emptyT;
				if (emptyT < t) points.push({ t: emptyT, remaining: 0 });
			} else {
				remaining -= (rate * (t - lastT)) / MS_PER_DAY;
			}
		}
		lastT = t;
	};

	for (const [i, ev] of events.entries()) {
		consumeUntil(ev.t);
		points.push({ t: ev.t, remaining }); // イベント直前
		if (ev.kind === 'add') remaining += ev.amount;
		else if (ev.kind === 'sub') remaining = Math.max(0, remaining - ev.amount);
		else remaining = Math.max(0, ev.value);
		if (remaining > 0) emptyAt = null;
		else if (ev.kind !== 'add') emptyAt = ev.t;
		points.push({ t: ev.t, remaining }); // イベント直後
		rate = rates[i] ?? firstKnownRate;
	}

	if (now > lastT) {
		consumeUntil(now);
		points.push({ t: now, remaining });
	}

	// 初期のレートの誤差による「実在しない在庫」を消す上限。直近の収支(balanceCap)が使える品目(購入しか
	// 記録しない)はそれを、使えない品目(アンカーや定期便の購入がある)は、最後のアンカーから今のレートで
	// たどり直した残量(replayFromAnchor)を使う。ウォークより増やすことはない。
	// グラフは now に縦の段差を入れず(拡大すると現在でガクッと落ちて見えるため)、最後のイベントから
	// now までの線分の終点をその値に差し替えて、その区間で滑らかにつなぐ。
	if (!manual) {
		const cap = balanceCap(input, rate, now) ?? replayFromAnchor(input, rate, now);
		if (cap !== null && cap.remaining < remaining) {
			remaining = cap.remaining;
			emptyAt = cap.emptyAt;
			const last = points[points.length - 1];
			const lastEventT = events[events.length - 1].t;
			if (now > lastEventT && last.t === now) {
				// 上限を下回っていれば 0 到達点は無い(区間中に 0 なら上限は掛からない)ので、末尾だけ差し替えればよい。
				last.remaining = remaining;
			} else {
				// イベントがちょうど now にあって線分が無いときだけ段差にする。
				points.push({ t: now, remaining });
			}
		}
	}

	return { points, remaining, emptyAt };
}

/**
 * ある品目の残量・枯渇予想日・購入推奨日を推定する。
 *
 * 残量 = walkRemaining による時系列ウォーク(区間ごとにその時点のレートで消費、0 下限)。
 * 枯渇予想日 = 残量 0 ならその到達時刻、正なら now + 残量 ÷ 最新レート(将来の定期便配送は織り込まない)。
 * 購入推奨日 = 合計の消費を上側 90% 点 r̂·(t + z·cv·g(t)) で見積もって定期便込みに 0 になる時刻
 *   − リードタイム(品目固有 > 全体既定)。g は spreadDays。1 年以内に 0 にならなければ null(定期便で足りる)。
 *   残量 0 なら 枯渇予想日 − リードタイム(ADR 0001 改訂)。
 * 手動モード(ADR 0013)は推定しないため、残量だけを返しレート・枯渇予想・購入推奨日は常に null。
 */
export function estimate(input: EstimateInput, now: number): Estimate {
	if (input.trackingMode === 'manual') {
		const remaining = walkRemaining(input, now)?.remaining ?? null;
		return {
			ratePerDay: null,
			remaining,
			remainingClamped: remaining,
			depletionAt: null,
			recommendedPurchaseAt: null
		};
	}
	// 未来の日付のイベントは、残量にもレートにも使わない。
	const known = withEffectiveRanOuts(pastOnly(input, now));
	const { rate: ratePerDay, pool } = rateWithPool(known);
	const walked = walk(known, now);

	if (walked === null) {
		return {
			ratePerDay,
			remaining: null,
			remainingClamped: null,
			depletionAt: null,
			recommendedPurchaseAt: null
		};
	}

	const { remaining } = walked;
	let depletionAt: number | null = null;
	if (ratePerDay !== null && ratePerDay > 0) {
		depletionAt = remaining > 0 ? now + (remaining / ratePerDay) * MS_PER_DAY : (walked.emptyAt ?? now);
	}

	let recommendedPurchaseAt: number | null = null;
	if (depletionAt !== null && ratePerDay !== null) {
		const leadMs = (input.leadTimeDays ?? input.defaultLeadTimeDays) * MS_PER_DAY;
		if (remaining <= 0) {
			// もう尽きている。推奨日は尽きた時刻からリードタイムを引いた過去の日。
			recommendedPurchaseAt = depletionAt - leadMs;
		} else {
			// 余裕は消費量に掛ける: 各時点までの合計の消費の上側 90% 点で、定期便込みに 0 になる時刻を出す。
			// 定期便があると枯渇時刻は消費に対して非線形なので、時間を縮めるのでは足りない。
			const cv = rateVariation(pool);
			const intervalDays = typicalIntervalDays(pool) ?? input.provisionalDaysToDeplete;
			const fastConsumption = (days: number) =>
				ratePerDay * (days + SAFETY_Z * cv * spreadDays(days, intervalDays));
			const fastAt = projectedDepletionAt(remaining, fastConsumption, input.subscriptions, now);
			if (fastAt !== null) recommendedPurchaseAt = fastAt - leadMs;
		}
	}

	return { ratePerDay, remaining, remainingClamped: remaining, depletionAt, recommendedPurchaseAt };
}

/** StockItem から EstimateInput の品目固有フィールドを埋めるヘルパ。 */
export function estimateInputFromItem(
	item: Pick<StockItem, 'leadTimeDays' | 'provisionalDaysToDeplete' | 'trackingMode'>,
	data: {
		defaultLeadTimeDays: number;
		subscriptions: SubscriptionSchedule[];
		purchases: Purchase[];
		ranOutEvents: RanOutEvent[];
		adjustments: RemainingAdjustment[];
		usageEvents?: UsageEvent[];
	}
): EstimateInput {
	return {
		provisionalDaysToDeplete: item.provisionalDaysToDeplete,
		leadTimeDays: item.leadTimeDays,
		defaultLeadTimeDays: data.defaultLeadTimeDays,
		subscriptions: data.subscriptions,
		purchases: data.purchases,
		ranOutEvents: data.ranOutEvents,
		adjustments: data.adjustments,
		trackingMode: item.trackingMode,
		usageEvents: data.usageEvents ?? []
	};
}

/**
 * 管理モードの切替に、その時点の実残量(新しいアンカー)が要るか(ADR 0013)。
 * 推定 → 手動は推定残量を引き継がないため必須。手動 → 推定や変更なしは不要。
 */
export function switchNeedsCurrentRemaining(from: TrackingMode, to: TrackingMode | undefined): boolean {
	return from !== 'manual' && to === 'manual';
}
