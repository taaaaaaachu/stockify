<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { RadioGroup, RadioGroupItem } from '#lib/components/ui/radio-group/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import X from '@lucide/svelte/icons/x';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { store } from '#lib/app/store.svelte.js';
	import { buildRow } from '#lib/domain/dashboard.js';
	import { estimateInputFromItem } from '#lib/domain/estimate.js';
	import { remainingTrajectory } from '#lib/domain/trajectory.js';
	import {
		formatDate,
		formatDepletion,
		formatNumber,
		formatQuantity,
		localDateInput,
		dateInputToTimestamp
	} from '#lib/format.js';
	import StatusBadge from '#lib/components/StatusBadge.svelte';
	import ModeBadge from '#lib/components/ModeBadge.svelte';
	import RemainingBar from '#lib/components/RemainingBar.svelte';
	import HistoryChart from '#lib/components/HistoryChart.svelte';
	import ProductLinksEditor from '#lib/components/ProductLinksEditor.svelte';

	const id = $derived(page.params.id ?? '');

	const bundle = $derived(store.bundle(id));
	const row = $derived(bundle ? buildRow(bundle, store.settings, store.now) : null);
	const trajectory = $derived(
		bundle
			? remainingTrajectory(
					estimateInputFromItem(bundle.item, {
						defaultLeadTimeDays: store.settings.defaultLeadTimeDays,
						// 残量推移(グラフ)はレートと履歴だけで決まり、この値は使わないため null で足りる。
						nextSubscriptionDeliveryAt: null,
						purchases: bundle.purchases,
						ranOutEvents: bundle.ranOutEvents,
						adjustments: bundle.adjustments,
						usageEvents: bundle.usageEvents
					}),
					store.now
				)
			: []
	);
	const purchasesDesc = $derived(
		bundle ? [...bundle.purchases].sort((a, b) => b.purchasedAt - a.purchasedAt) : []
	);
	// 使い切り・補正の履歴も新しい順に。リアクティブ状態を直接 sort すると
	// 描画中に状態を書き換えることになり(state_unsafe_mutation)、詳細画面が
	// 開けなくなるため、必ずコピーしてから並べ替える。
	const ranOutsDesc = $derived(bundle ? [...bundle.ranOutEvents].sort((a, b) => b.at - a.at) : []);
	const adjustmentsDesc = $derived(bundle ? [...bundle.adjustments].sort((a, b) => b.at - a.at) : []);
	const usagesDesc = $derived(bundle ? [...(bundle.usageEvents ?? [])].sort((a, b) => b.at - a.at) : []);
	const manual = $derived(bundle?.item.trackingMode === 'manual');
	const activeSub = $derived(bundle?.subscriptions.find((s) => !s.paused) ?? bundle?.subscriptions[0]);

	// type="number" の bind:value は数値化されるため、数値・文字列どちらも受ける。
	function numOrNull(v: unknown): number | null {
		if (typeof v === 'number') return Number.isFinite(v) ? v : null;
		if (typeof v === 'string') {
			const t = v.trim();
			if (t === '') return null;
			const n = Number(t);
			return Number.isFinite(n) ? n : null;
		}
		return null;
	}

	// --- 購入追加 ---
	// 直近の購入(空欄で追加したときの既定値・プレースホルダーに使う)。
	const lastPurchase = $derived(purchasesDesc[0]);
	let pVolume = $state('');
	let pDate = $state(localDateInput());
	let pPrice = $state('');
	async function addPurchase(e: SubmitEvent) {
		e.preventDefault();
		// 内容量が空なら前回の購入と同じ量にする。
		let v = numOrNull(pVolume);
		if (v === null) v = lastPurchase?.volume ?? null;
		if (v === null || v <= 0) return;
		// 価格が空なら前回の価格を引き継ぐ。
		let price = numOrNull(pPrice);
		if (price === null) price = lastPurchase?.price ?? null;
		await store.addPurchase({
			itemId: id,
			volume: v,
			price,
			// 当日なら現在時刻。使い切り直後の購入が即・使い切り扱いにならないように。
			purchasedAt: dateInputToTimestamp(pDate),
			source: 'manual'
		});
		pVolume = '';
		pPrice = '';
	}

	// --- 購入編集 ---
	let editingPurchaseId = $state<string | null>(null);
	let ePurchaseVolume = $state('');
	let ePurchaseDate = $state('');
	let ePurchasePrice = $state('');
	function startEditPurchase(p: (typeof purchasesDesc)[number]) {
		editingPurchaseId = p.id;
		ePurchaseVolume = String(p.volume);
		ePurchaseDate = localDateInput(new Date(p.purchasedAt));
		ePurchasePrice = p.price === null ? '' : String(p.price);
	}
	async function savePurchaseEdit(e: SubmitEvent) {
		e.preventDefault();
		if (!editingPurchaseId) return;
		const volume = numOrNull(ePurchaseVolume);
		const price = numOrNull(ePurchasePrice);
		if (volume === null || volume <= 0 || !ePurchaseDate) return;
		await store.editPurchase(editingPurchaseId, {
			volume,
			price,
			purchasedAt: dateInputToTimestamp(ePurchaseDate)
		});
		editingPurchaseId = null;
	}

	// --- 残量補正 ---
	let adjRemaining = $state('');
	async function addAdjustment(e: SubmitEvent) {
		e.preventDefault();
		const v = numOrNull(adjRemaining);
		if (v === null || v < 0) return;
		await store.addAdjustment({ itemId: id, at: Date.now(), remaining: v });
		adjRemaining = '';
	}

	// --- 使用(手動モードのみ、ADR 0013) ---
	let usageVolume = $state('');
	async function addUsage(e: SubmitEvent) {
		e.preventDefault();
		const v = numOrNull(usageVolume);
		if (v === null || v <= 0) return;
		await store.addUsage({ itemId: id, at: Date.now(), volume: v });
		usageVolume = '';
	}

	async function markRanOut() {
		await store.markRanOut(id, Date.now());
	}

	// --- 定期便 ---
	let subInterval = $state('60');
	let subNext = $state(new Date().toISOString().slice(0, 10));
	let subVolume = $state('');
	let subQty = $state('1');
	async function addSubscription(e: SubmitEvent) {
		e.preventDefault();
		const interval = numOrNull(subInterval);
		const vol = numOrNull(subVolume);
		const qty = numOrNull(subQty);
		if (interval === null || interval <= 0 || vol === null || vol <= 0 || qty === null || qty <= 0)
			return;
		await store.addSubscription({
			itemId: id,
			intervalDays: interval,
			nextDeliveryAt: new Date(subNext).getTime(),
			volumePerDelivery: vol,
			quantityPerDelivery: qty,
			paused: false
		});
		subVolume = '';
	}

	// 次回配送を 1 回スキップ(次回予定日を 1 間隔ぶん先送り、購入は生成しない)。
	async function skipSubscription() {
		if (!activeSub) return;
		await store.skipSubscription(activeSub);
	}

	// 次回日変更(その場で type=date、今日以降のみ)。
	const todayInput = localDateInput();
	let editingNext = $state(false);
	let nextDate = $state('');
	function startEditNext() {
		if (!activeSub) return;
		nextDate = localDateInput(new Date(activeSub.nextDeliveryAt));
		editingNext = true;
	}
	async function saveNextDate(e: SubmitEvent) {
		e.preventDefault();
		if (!activeSub) return;
		await store.setSubscriptionNextDelivery(activeSub.id, dateInputToTimestamp(nextDate));
		editingNext = false;
	}

	// --- 品目編集 ---
	let editing = $state(false);
	let eName = $state('');
	let eUnit = $state('');
	let eCategory = $state('');
	let eLead = $state('');
	let eProv = $state('');
	let eMode = $state<'estimated' | 'manual'>('estimated');
	let eThreshold = $state('');
	// 推定 → 手動の切替時だけ入力する実残量(推定残量は引き継がない。ADR 0013)。
	let eCurrent = $state('');
	let editError = $state('');
	const switchingToManual = $derived(bundle?.item.trackingMode !== 'manual' && eMode === 'manual');
	function startEdit() {
		if (!bundle) return;
		eName = bundle.item.name;
		eUnit = bundle.item.unit;
		eCategory = bundle.item.category ?? '';
		eLead = bundle.item.leadTimeDays === null ? '' : String(bundle.item.leadTimeDays);
		eProv =
			bundle.item.provisionalDaysToDeplete === null
				? ''
				: String(bundle.item.provisionalDaysToDeplete);
		eMode = bundle.item.trackingMode;
		eThreshold = bundle.item.lowStockThreshold === null ? '' : String(bundle.item.lowStockThreshold);
		eCurrent = '';
		editError = '';
		editing = true;
	}
	async function saveEdit(e: SubmitEvent) {
		e.preventDefault();
		if (eName.trim() === '' || eUnit.trim() === '') return;
		editError = '';
		const current = numOrNull(eCurrent);
		if (switchingToManual && (current === null || current < 0)) {
			editError = '手動に切り替えるには、今の残量を 0 以上で入力してください。';
			return;
		}
		await store.editItem(id, {
			name: eName.trim(),
			unit: eUnit.trim(),
			category: eCategory.trim() === '' ? null : eCategory.trim(),
			leadTimeDays: numOrNull(eLead),
			provisionalDaysToDeplete: numOrNull(eProv),
			trackingMode: eMode,
			lowStockThreshold: numOrNull(eThreshold),
			...(switchingToManual ? { currentRemaining: current! } : {})
		});
		editing = false;
	}

	async function removeItem() {
		if (!confirm('この品目と配下のすべての記録を削除します。よろしいですか?')) return;
		await store.removeItem(id);
		await goto(resolve('/'));
	}

	// 入力欄のラベル。flex-basis を持たせて、狭い画面では縦積みに折り返す。
	const field = 'grid min-w-0 flex-[1_1_7rem] gap-1 text-sm';
	// iPhone の Safari は日付欄を独自描画し、幅を無視してはみ出すことがある。
	const dateInput = 'appearance-none [&::-webkit-date-and-time-value]:text-left';
</script>

<a href={resolve('/')} class="text-sm text-muted-foreground hover:text-foreground">← 在庫へ戻る</a>

{#if !store.loaded}
	<p class="mt-2 text-muted-foreground">読み込み中…</p>
{:else if !bundle || !row}
	<p class="mt-2 text-muted-foreground">品目が見つかりません。</p>
{:else}
	<div class="mt-2 flex flex-col gap-4">
		<!-- ヘッダ + 推定サマリ -->
		<Card>
			<CardContent class="flex flex-col gap-3">
				<div class="flex items-center gap-2">
					<h1 class="text-xl font-semibold">{bundle.item.name}</h1>
					{#if bundle.item.category}
						<span class="text-sm text-muted-foreground">{bundle.item.category}</span>
					{/if}
					<ModeBadge mode={bundle.item.trackingMode} />
					<span class="ml-auto"><StatusBadge status={row.status} /></span>
				</div>
				<RemainingBar fraction={row.remainingFraction} status={row.status} />
				{#if manual}
					<!-- 手動モードは推定しない: 実数の残りと最終確認日だけ(ADR 0013)。 -->
					<div class="grid grid-cols-2 gap-2 text-sm">
						<div>残り: <b>{formatQuantity(row.estimate.remainingClamped, bundle.item.unit)}</b></div>
						<div>最終確認: <b>{formatDate(row.lastEventAt)}</b></div>
						<div>
							在庫わずか:
							<b>{bundle.item.lowStockThreshold === null ? '通知しない' : `${formatQuantity(bundle.item.lowStockThreshold, bundle.item.unit)} 以下`}</b>
						</div>
					</div>
				{:else}
					<div class="grid grid-cols-2 gap-2 text-sm">
						<div>推定残量: <b>{formatQuantity(row.estimate.remainingClamped, bundle.item.unit)}</b></div>
						<div>
							消費レート:
							<b>{row.estimate.ratePerDay === null ? '—' : `${formatNumber(row.estimate.ratePerDay)} ${bundle.item.unit}/日`}</b>
						</div>
						<div>枯渇予想: <b>{formatDate(row.estimate.depletionAt)}</b>({formatDepletion(row.estimate.depletionAt, store.now)})</div>
						<div>
							購入推奨:
							<b>
								{#if row.estimate.recommendedPurchaseAt !== null}
									{formatDate(row.estimate.recommendedPurchaseAt)}
								{:else if row.hasActiveSubscription}
									定期便で自動補充
								{:else}
									—
								{/if}
							</b>
						</div>
					</div>
				{/if}
			</CardContent>
		</Card>

		<!-- 履歴グラフ -->
		<Card>
			<CardHeader><CardTitle>残量の推移</CardTitle></CardHeader>
			<CardContent>
				<HistoryChart points={trajectory} unit={bundle.item.unit} />
			</CardContent>
		</Card>

		<!-- クイック操作 -->
		<Card>
			<CardHeader><CardTitle>記録する</CardTitle></CardHeader>
			<CardContent class="flex flex-col gap-3">
				{#if manual}
					<form onsubmit={addUsage} class="flex items-center gap-2">
						<Input bind:value={usageVolume} type="number" step="any" min="0" placeholder="使った量" class="w-28" />
						<Button type="submit">使用を記録</Button>
					</form>
				{/if}
				<div class="flex flex-wrap gap-2">
					<Button variant="destructive" onclick={markRanOut}>空になった</Button>
					<form onsubmit={addAdjustment} class="flex items-center gap-2">
						<Input bind:value={adjRemaining} type="number" step="any" min="0" placeholder="今の残量" class="w-28" />
						<Button type="submit" variant="outline">残量を補正</Button>
					</form>
				</div>

				<form onsubmit={addPurchase} class="flex flex-wrap items-end gap-3">
					<label class={field}
						>内容量
						<Input
							bind:value={pVolume}
							type="number"
							step="any"
							min="0"
							placeholder={lastPurchase ? `${lastPurchase.volume}(前回と同じ)` : '300'}
						/></label
					>
					<label class={field}
						>購入日
						<Input bind:value={pDate} type="date" required class={dateInput} /></label
					>
					<label class={field}
						>価格(任意)
						<Input
							bind:value={pPrice}
							type="number"
							step="any"
							min="0"
							placeholder={lastPurchase?.price != null ? `${lastPurchase.price}` : '250'}
						/></label
					>
					<Button type="submit">購入を追加</Button>
				</form>
			</CardContent>
		</Card>

		<!-- 定期便 -->
		<Card>
			<CardHeader><CardTitle>定期便</CardTitle></CardHeader>
			<CardContent class="flex flex-col gap-3">
				{#if activeSub}
					<div class="text-sm">
						{activeSub.intervalDays}日ごとに {formatQuantity(
							activeSub.volumePerDelivery * activeSub.quantityPerDelivery,
							bundle.item.unit
						)} ・ 次回 {formatDate(activeSub.nextDeliveryAt)}
						{#if activeSub.paused}<span class="text-muted-foreground">(一時停止中)</span>{/if}
					</div>
					<div class="flex flex-wrap gap-2">
						{#if !activeSub.paused}
							<Button variant="outline" size="sm" onclick={skipSubscription}>スキップ</Button>
						{/if}
						<Button variant="outline" size="sm" onclick={startEditNext}>次回日変更</Button>
						<Button variant="outline" size="sm" onclick={() => store.editSubscription(activeSub.id, { paused: !activeSub.paused })}
							>{activeSub.paused ? '再開' : '一時停止'}</Button
						>
						<Button variant="destructive" size="sm" onclick={() => store.removeSubscription(activeSub.id)}>解約</Button>
					</div>
					{#if editingNext}
						<form onsubmit={saveNextDate} class="flex flex-wrap items-center gap-2">
							<Input bind:value={nextDate} type="date" min={todayInput} required class="w-44 {dateInput}" />
							<Button type="submit">変更</Button>
							<Button type="button" variant="outline" onclick={() => (editingNext = false)}>やめる</Button>
						</form>
					{/if}
				{:else}
					<form onsubmit={addSubscription} class="flex flex-wrap items-end gap-3">
						<label class={field}>間隔(日)<Input bind:value={subInterval} type="number" step="any" min="1" required /></label>
						<label class={field}>次回予定日<Input bind:value={subNext} type="date" required class={dateInput} /></label>
						<label class={field}>1回の内容量<Input bind:value={subVolume} type="number" step="any" min="0" placeholder="300" required /></label>
						<label class={field}>個数<Input bind:value={subQty} type="number" step="any" min="1" /></label>
						<Button type="submit">定期便を登録</Button>
					</form>
				{/if}
			</CardContent>
		</Card>

		<!-- 購入履歴 -->
		<Card>
			<CardHeader><CardTitle>購入履歴</CardTitle></CardHeader>
			<CardContent class="flex flex-col gap-3">
				{#if purchasesDesc.length === 0}
					<p class="text-sm text-muted-foreground">まだ購入がありません。</p>
				{:else}
					<ul class="flex flex-col divide-y">
						{#each purchasesDesc as p (p.id)}
							<li class="flex items-center gap-2 py-1 text-sm">
								<span>{formatDate(p.purchasedAt)}</span>
								<span>{formatQuantity(p.volume, bundle.item.unit)}</span>
								{#if p.price !== null}<span class="text-muted-foreground">¥{p.price}</span>{/if}
								{#if p.source === 'subscription'}
									<Badge variant="secondary">定期便</Badge>
								{/if}
								<Button variant="ghost" size="sm" class="ml-auto" onclick={() => startEditPurchase(p)} aria-label="編集">編集</Button>
								<Button variant="ghost" size="icon-sm" class="text-destructive" onclick={() => store.removePurchase(p.id)} aria-label="削除"><X /></Button>
							</li>
							{#if editingPurchaseId === p.id}
								<li class="py-2 text-sm">
									<form onsubmit={savePurchaseEdit} class="flex w-full flex-wrap items-end gap-2">
										<label class={field}>購入日<Input bind:value={ePurchaseDate} type="date" required class={dateInput} /></label>
										<label class={field}>内容量<Input bind:value={ePurchaseVolume} type="number" min="0" step="any" required /></label>
										<label class={field}>価格<Input bind:value={ePurchasePrice} type="number" min="0" step="any" /></label>
										<Button type="submit">保存</Button>
										<Button type="button" variant="outline" onclick={() => (editingPurchaseId = null)}>やめる</Button>
									</form>
								</li>
							{/if}
						{/each}
					</ul>
				{/if}
				{#if bundle.ranOutEvents.length > 0 || bundle.adjustments.length > 0 || usagesDesc.length > 0}
					<div class="flex flex-col text-sm text-muted-foreground">
						{#each ranOutsDesc as e (e.id)}
							<div class="flex items-center gap-2">
								<span>{formatDate(e.at)} 空になった</span>
								<Button variant="ghost" size="icon-xs" class="text-destructive" onclick={() => store.removeRanOut(e.id)} aria-label="削除"><X /></Button>
							</div>
						{/each}
						{#each usagesDesc as u (u.id)}
							<div class="flex items-center gap-2">
								<span>{formatDate(u.at)} 使用 {formatQuantity(u.volume, bundle.item.unit)}</span>
								<Button variant="ghost" size="icon-xs" class="text-destructive" onclick={() => store.removeUsage(u.id)} aria-label="削除"><X /></Button>
							</div>
						{/each}
						{#each adjustmentsDesc as a (a.id)}
							<div class="flex items-center gap-2">
								<span>{formatDate(a.at)} 残量補正 → {formatQuantity(a.remaining, bundle.item.unit)}</span>
								<Button variant="ghost" size="icon-xs" class="text-destructive" onclick={() => store.removeAdjustment(a.id)} aria-label="削除"><X /></Button>
							</div>
						{/each}
					</div>
				{/if}
			</CardContent>
		</Card>

		<!-- 品目設定 -->
		<Card>
			<CardHeader class="flex items-center">
				<CardTitle>品目の設定</CardTitle>
				{#if !editing}
					<Button variant="outline" size="sm" class="ml-auto" onclick={startEdit}>編集</Button>
				{/if}
			</CardHeader>
			<CardContent class="flex flex-col gap-3">
				{#if editing}
					<form onsubmit={saveEdit} class="flex flex-col gap-3">
						<div class="flex flex-wrap gap-3">
							<label class={field}>品目名<Input bind:value={eName} required /></label>
							<label class={field}>単位<Input bind:value={eUnit} required /></label>
						</div>
						<div class="flex flex-wrap gap-3">
							<label class={field}>カテゴリ / 保管場所<Input bind:value={eCategory} list="category-options" /></label>
							<datalist id="category-options">
								{#each store.categories as c (c)}
									<option value={c}></option>
								{/each}
							</datalist>
							<label class={field}>リードタイム(日)<Input bind:value={eLead} type="number" step="any" min="0" placeholder="既定" /></label>
						</div>
						<fieldset class="rounded-lg border p-3">
							<legend class="px-1 text-sm text-muted-foreground">管理モード</legend>
							<RadioGroup bind:value={eMode}>
								<div class="flex items-center gap-2">
									<RadioGroupItem value="estimated" id="emode-estimated" />
									<Label for="emode-estimated" class="font-normal">推定</Label>
								</div>
								<div class="flex items-center gap-2">
									<RadioGroupItem value="manual" id="emode-manual" />
									<Label for="emode-manual" class="font-normal">手動(使った分を記録して実数で管理)</Label>
								</div>
							</RadioGroup>
						</fieldset>
						{#if eMode === 'manual'}
							<div class="flex flex-wrap gap-3">
								{#if switchingToManual}
									<label class={field}>今の残量(必須)<Input bind:value={eCurrent} type="number" step="any" min="0" required placeholder="実際に数えた量" /></label>
								{/if}
								<label class={field}>在庫わずかの閾値<Input bind:value={eThreshold} type="number" step="any" min="0" placeholder="空欄なら通知しない" /></label>
							</div>
							{#if switchingToManual}
								<small class="text-muted-foreground">推定残量は引き継がず、入力した残量を基準に「購入 − 使用」で管理します。</small>
							{/if}
						{:else}
							<label class={field}>仮の値: 約何日で使い切る<Input bind:value={eProv} type="number" step="any" min="0" /></label>
						{/if}
						{#if editError}<p class="text-sm text-destructive">{editError}</p>{/if}
						<div class="flex gap-2">
							<Button type="submit">保存</Button>
							<Button type="button" variant="outline" onclick={() => (editing = false)}>やめる</Button>
						</div>
					</form>
				{:else}
					<div class="text-sm text-muted-foreground">
						単位 {bundle.item.unit} ・ {manual
							? '手動管理'
							: `リードタイム ${bundle.item.leadTimeDays === null
								? `既定(${store.settings.defaultLeadTimeDays}日)`
								: `${bundle.item.leadTimeDays}日`}`}
					</div>
					<div>
						<h3 class="text-sm font-medium">商品リンク</h3>
						<ProductLinksEditor itemId={id} links={bundle.productLinks ?? []} />
					</div>
				{/if}
				<Button variant="destructive" class="self-start" onclick={removeItem}>この品目を削除</Button>
			</CardContent>
		</Card>
	</div>
{/if}
