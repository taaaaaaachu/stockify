<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Card, CardContent } from '#lib/components/ui/card/index.js';
	import { resolve } from '$app/paths';
	import { store } from '#lib/app/store.svelte.js';
	import {
		dateInputToTimestamp,
		formatDate,
		formatDaysUntil,
		formatQuantity,
		localDateInput
	} from '#lib/format.js';
	import { MS_PER_DAY } from '#lib/domain/estimate.js';

	type SubscriptionRow = {
		item: (typeof store.bundles)[number]['item'];
		subscription: (typeof store.bundles)[number]['subscriptions'][number];
	};

	const subscriptionRows = $derived(
		store.bundles
			.flatMap((bundle) =>
				bundle.subscriptions.map((subscription) => ({ item: bundle.item, subscription }))
			)
			.sort((a, b) => {
				if (a.subscription.paused !== b.subscription.paused) {
					return Number(a.subscription.paused) - Number(b.subscription.paused);
				}
				if (a.subscription.nextDeliveryAt !== b.subscription.nextDeliveryAt) {
					return a.subscription.nextDeliveryAt - b.subscription.nextDeliveryAt;
				}
				return a.item.name.localeCompare(b.item.name, 'ja');
			}) satisfies SubscriptionRow[]
	);

	const activeRows = $derived(subscriptionRows.filter((row) => !row.subscription.paused));
	const pausedRows = $derived(subscriptionRows.filter((row) => row.subscription.paused));
	const dueSoonRows = $derived(
		subscriptionRows.filter(
			(row) => !row.subscription.paused && row.subscription.nextDeliveryAt <= store.now + 7 * MS_PER_DAY
		)
	);

	// 次回日入力の下限(今日)。過去日は store 側で無視されるため、UI でも選ばせない。
	const todayInput = $derived(localDateInput(new Date(store.now)));

	let busy = $state<string | null>(null);
	let editingNextId = $state<string | null>(null);
	let nextDate = $state('');

	function startEditNext(row: SubscriptionRow) {
		editingNextId = row.subscription.id;
		nextDate = localDateInput(new Date(row.subscription.nextDeliveryAt));
	}

	async function saveNextDate(row: SubscriptionRow, e: SubmitEvent) {
		e.preventDefault();
		busy = row.subscription.id;
		try {
			await store.setSubscriptionNextDelivery(row.subscription.id, dateInputToTimestamp(nextDate));
			editingNextId = null;
		} finally {
			busy = null;
		}
	}

	async function togglePaused(row: SubscriptionRow) {
		busy = row.subscription.id;
		try {
			await store.editSubscription(row.subscription.id, { paused: !row.subscription.paused });
		} finally {
			busy = null;
		}
	}

	async function skip(row: SubscriptionRow) {
		busy = row.subscription.id;
		try {
			await store.skipSubscription(row.subscription);
		} finally {
			busy = null;
		}
	}

	async function remove(row: SubscriptionRow) {
		if (!confirm(`「${row.item.name}」の定期便を解約します。よろしいですか?`)) return;
		busy = row.subscription.id;
		try {
			await store.removeSubscription(row.subscription.id);
		} finally {
			busy = null;
		}
	}
</script>

{#snippet subscriptionCard(row: SubscriptionRow)}
	{@const sub = row.subscription}
	<Card size="sm" class={sub.paused ? 'opacity-90' : ''}>
		<CardContent class="flex flex-col gap-3">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div class="flex flex-col gap-1">
					<div class="flex flex-wrap items-center gap-2">
						<a href={resolve('/items/[id]', { id: row.item.id })} class="font-semibold hover:underline">{row.item.name}</a>
						{#if row.item.category}
							<span class="text-xs text-muted-foreground">{row.item.category}</span>
						{/if}
						{#if sub.paused}
							<Badge variant="outline" class="text-muted-foreground">一時停止中</Badge>
						{:else}
							<Badge variant="secondary">稼働中</Badge>
						{/if}
					</div>
					<div class="text-sm text-muted-foreground">
						{sub.intervalDays}日ごとに {formatQuantity(
							sub.volumePerDelivery * sub.quantityPerDelivery,
							row.item.unit
						)} ・ 次回 {formatDate(sub.nextDeliveryAt)}{#if !sub.paused}
							({formatDaysUntil((sub.nextDeliveryAt - store.now) / MS_PER_DAY)}){/if}
					</div>
				</div>
				<div class="flex flex-wrap gap-2">
					{#if sub.paused}
						<Button variant="outline" size="sm" onclick={() => togglePaused(row)} disabled={busy === sub.id}>再開</Button>
					{:else}
						<Button variant="outline" size="sm" onclick={() => skip(row)} disabled={busy === sub.id}>スキップ</Button>
					{/if}
					<Button variant="outline" size="sm" onclick={() => startEditNext(row)}>次回日変更</Button>
					{#if !sub.paused}
						<Button variant="outline" size="sm" onclick={() => togglePaused(row)} disabled={busy === sub.id}>一時停止</Button>
					{/if}
					<Button variant="destructive" size="sm" onclick={() => remove(row)} disabled={busy === sub.id}>解約</Button>
				</div>
			</div>

			{#if editingNextId === sub.id}
				<form onsubmit={(e) => saveNextDate(row, e)} class="flex flex-wrap items-center gap-2">
					<Input
						bind:value={nextDate}
						type="date"
						min={todayInput}
						required
						class="w-44 appearance-none [&::-webkit-date-and-time-value]:text-left"
					/>
					<Button type="submit">保存</Button>
					<Button type="button" variant="outline" onclick={() => (editingNextId = null)}>やめる</Button>
				</form>
			{/if}
		</CardContent>
	</Card>
{/snippet}

<div class="mb-4 flex flex-wrap items-start justify-between gap-4">
	<div>
		<h1 class="text-2xl font-semibold">定期便一覧</h1>
		<p class="mt-1 text-sm text-muted-foreground">
			定期購入の予定、停止中のもの、次回配送日の変更をまとめて管理します。
		</p>
	</div>
	<Button href={resolve('/')} variant="outline">在庫へ戻る</Button>
</div>

{#if !store.loaded}
	<p class="text-muted-foreground">読み込み中…</p>
{:else if subscriptionRows.length === 0}
	<Card>
		<CardContent class="flex flex-col gap-2">
			<p>まだ定期便がありません。</p>
			<p class="text-muted-foreground">品目の詳細画面から定期便を登録すると、この一覧でまとめて確認できます。</p>
		</CardContent>
	</Card>
{:else}
	<div class="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
		{#each [{ label: '登録数', count: subscriptionRows.length }, { label: '稼働中', count: activeRows.length }, { label: '一時停止中', count: pausedRows.length }, { label: '7日以内の予定', count: dueSoonRows.length }] as stat (stat.label)}
			<Card size="sm">
				<CardContent>
					<div class="text-xs text-muted-foreground">{stat.label}</div>
					<div class="mt-1 text-2xl font-semibold">{stat.count}件</div>
				</CardContent>
			</Card>
		{/each}
	</div>

	<section class="mb-5">
		<h2 class="mb-2 font-medium">稼働中</h2>
		{#if activeRows.length === 0}
			<p class="text-muted-foreground">いま稼働中の定期便はありません。</p>
		{:else}
			<div class="flex flex-col gap-3">
				{#each activeRows as row (row.subscription.id)}
					{@render subscriptionCard(row)}
				{/each}
			</div>
		{/if}
	</section>

	<section>
		<h2 class="mb-2 font-medium">一時停止中</h2>
		{#if pausedRows.length === 0}
			<p class="text-muted-foreground">一時停止中の定期便はありません。</p>
		{:else}
			<div class="flex flex-col gap-3">
				{#each pausedRows as row (row.subscription.id)}
					{@render subscriptionCard(row)}
				{/each}
			</div>
		{/if}
	</section>
{/if}
