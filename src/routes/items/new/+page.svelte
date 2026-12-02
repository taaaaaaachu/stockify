<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { RadioGroup, RadioGroupItem } from '#lib/components/ui/radio-group/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import Plus from '@lucide/svelte/icons/plus';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { store } from '#lib/app/store.svelte.js';
	import { localDateInput, dateInputToTimestamp } from '#lib/format.js';

	let name = $state('');
	let unit = $state('ml');
	let category = $state('');
	let leadTime = $state('');
	// 初回購入(内容量+日時)と仮の値をまとめて登録できるようにする。
	let firstVolume = $state('');
	let firstDate = $state(localDateInput());
	let firstPrice = $state('');
	let provisionalDays = $state('30');
	// 管理モード(ADR 0013)。手動は推定せず実数で管理する(電池・電球など)。
	let trackingMode = $state<'estimated' | 'manual'>('estimated');
	let lowStockThreshold = $state('');
	let productLinks = $state([{ label: '', url: '' }]);
	let saving = $state(false);
	let error = $state('');

	// type="number" の bind:value は数値化されるため、数値・文字列どちらも受ける。
	function parseNumberOrNull(v: unknown): number | null {
		if (typeof v === 'number') return Number.isFinite(v) ? v : null;
		if (typeof v === 'string') {
			const t = v.trim();
			if (t === '') return null;
			const n = Number(t);
			return Number.isFinite(n) ? n : null;
		}
		return null;
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		if (name.trim() === '') {
			error = '品目名を入力してください。';
			return;
		}
		if (unit.trim() === '') {
			error = '単位を入力してください。';
			return;
		}
		const vol = parseNumberOrNull(firstVolume);
		if (vol === null || vol <= 0) {
			error = '初回の内容量を正の数で入力してください。';
			return;
		}
		const manual = trackingMode === 'manual';
		const prov = manual ? null : parseNumberOrNull(provisionalDays);
		if (!manual && (prov === null || prov <= 0)) {
			error = '「約何日で使い切るか」を正の数で入力してください。';
			return;
		}
		const threshold = manual ? parseNumberOrNull(lowStockThreshold) : null;
		if (threshold !== null && threshold < 0) {
			error = '在庫わずかの閾値は 0 以上で入力してください。';
			return;
		}

		saving = true;
		try {
			const id = await store.addItem({
				name: name.trim(),
				unit: unit.trim(),
				category: category.trim() === '' ? null : category.trim(),
				leadTimeDays: manual ? null : parseNumberOrNull(leadTime),
				provisionalDaysToDeplete: prov,
				trackingMode,
				lowStockThreshold: threshold
			});
			await store.addPurchase({
				itemId: id,
				volume: vol,
				price: parseNumberOrNull(firstPrice),
				purchasedAt: dateInputToTimestamp(firstDate),
				source: 'manual'
			});
			for (const link of productLinks) {
				if (link.url.trim()) await store.addProductLink({ itemId: id, label: link.label.trim(), url: link.url.trim() });
			}
			await goto(resolve('/items/[id]', { id }));
		} finally {
			saving = false;
		}
	}
</script>

<a href={resolve('/')} class="text-sm text-muted-foreground hover:text-foreground">← 在庫へ戻る</a>
<h1 class="mt-2 mb-4 text-2xl font-semibold">品目を追加</h1>

<form onsubmit={submit} class="flex flex-col gap-4">
	<label class="grid gap-1.5 text-sm font-medium">
		品目名
		<Input bind:value={name} placeholder="食器用洗剤" required />
	</label>

	<div class="flex gap-4">
		<label class="grid flex-1 gap-1.5 text-sm font-medium">
			単位
			<Input bind:value={unit} placeholder="ml / g / m / 個" required />
		</label>
		<label class="grid flex-1 gap-1.5 text-sm font-medium">
			カテゴリ / 保管場所(任意)
			<Input bind:value={category} placeholder="キッチン" list="category-options" />
			<datalist id="category-options">
				{#each store.categories as c (c)}
					<option value={c}></option>
				{/each}
			</datalist>
		</label>
	</div>

	<fieldset class="rounded-lg border p-3">
		<legend class="px-1 text-sm text-muted-foreground">管理モード</legend>
		<RadioGroup bind:value={trackingMode}>
			<div class="flex items-center gap-2">
				<RadioGroupItem value="estimated" id="mode-estimated" />
				<Label for="mode-estimated" class="font-normal">推定(購入履歴から残量・枯渇予想を出す)</Label>
			</div>
			<div class="flex items-center gap-2">
				<RadioGroupItem value="manual" id="mode-manual" />
				<Label for="mode-manual" class="font-normal">手動(使った分を記録して実数で管理。たまにしか使わない品目向け)</Label>
			</div>
		</RadioGroup>
	</fieldset>

	<fieldset class="rounded-lg border p-3">
		<legend class="px-1 text-sm text-muted-foreground">{trackingMode === 'manual' ? '今の在庫' : '初回購入'}</legend>
		<div class="flex flex-wrap gap-4">
			<label class="grid min-w-28 flex-1 gap-1.5 text-sm font-medium">
				内容量
				<Input bind:value={firstVolume} type="number" step="any" min="0" placeholder="300" required />
			</label>
			<label class="grid min-w-36 flex-1 gap-1.5 text-sm font-medium">
				購入日
				<Input bind:value={firstDate} type="date" required class="appearance-none [&::-webkit-date-and-time-value]:text-left" />
			</label>
			<label class="grid min-w-28 flex-1 gap-1.5 text-sm font-medium">
				価格(任意・円)
				<Input bind:value={firstPrice} type="number" step="any" min="0" placeholder="250" />
			</label>
		</div>
	</fieldset>

	{#if trackingMode === 'manual'}
		<label class="grid gap-1.5 text-sm font-medium">
			在庫わずかの閾値(任意)
			<Input bind:value={lowStockThreshold} type="number" step="any" min="0" placeholder="例: 2" />
			<small class="font-normal text-muted-foreground">残りがこの値以下になったら「在庫わずか」として知らせます。空欄なら知らせません。</small>
		</label>
	{:else}
		<label class="grid gap-1.5 text-sm font-medium">
			仮の見積り: この内容量を約何日で使い切る?
			<Input bind:value={provisionalDays} type="number" step="any" min="0" />
			<small class="font-normal text-muted-foreground">購入を重ねると自動計算(長期平均)に切り替わり、精度が上がります。</small>
		</label>

		<label class="grid gap-1.5 text-sm font-medium">
			リードタイム(任意・日)
			<Input bind:value={leadTime} type="number" step="any" min="0" placeholder="未入力なら全体既定" />
			<small class="font-normal text-muted-foreground">購入推奨日を枯渇予想日の何日前にするか。空欄なら設定の既定値。</small>
		</label>
	{/if}

	<fieldset class="flex flex-col gap-2 rounded-lg border p-3">
		<legend class="px-1 text-sm text-muted-foreground">商品リンク(任意)</legend>
		{#each productLinks as link, index (index)}
			<div class="flex items-end gap-2">
				<label class="grid flex-1 gap-1 text-xs">表示名<Input bind:value={link.label} maxlength={100} placeholder="Amazon" /></label>
				<label class="grid flex-[2] gap-1 text-xs">URL<Input bind:value={link.url} maxlength={2048} type="url" placeholder="https://..." /></label>
				{#if productLinks.length > 1}<Button type="button" variant="destructive" onclick={() => (productLinks = productLinks.filter((_, i) => i !== index))}>削除</Button>{/if}
			</div>
		{/each}
		<Button type="button" variant="outline" class="self-start" onclick={() => (productLinks = [...productLinks, { label: '', url: '' }])}
			><Plus />商品リンクを追加</Button
		>
		<small class="text-muted-foreground">空欄の行は無視されます。http/https のみ登録できます。</small>
	</fieldset>

	{#if error}
		<p class="text-sm text-destructive">{error}</p>
	{/if}

	<Button type="submit" size="lg" disabled={saving}>
		{saving ? '保存中…' : '登録する'}
	</Button>
</form>
