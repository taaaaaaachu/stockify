<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Card, CardContent } from '#lib/components/ui/card/index.js';
	import Check from '@lucide/svelte/icons/check';
	import { resolve } from '$app/paths';
	import { store } from '#lib/app/store.svelte.js';
	import { buildDashboard, lowStockList, shoppingList } from '#lib/domain/dashboard.js';
	import { formatDate, formatDepletion, formatQuantity } from '#lib/format.js';
	import StatusBadge from '#lib/components/StatusBadge.svelte';
	import { productLinkLabel } from '#lib/productLinks.js';

	const dashboard = $derived(buildDashboard(store.bundles, store.settings, store.now));
	// 購入推奨(推定モード)のあとに、在庫わずか(手動モード、ADR 0013)を並べる。
	const rows = $derived([...shoppingList(dashboard), ...lowStockList(dashboard)]);

	let busy = $state<string | null>(null);

	// 「買った」= 直近購入と同じ内容量で今日付けの購入を登録する。
	async function boughtNow(itemId: string) {
		const bundle = store.bundle(itemId);
		if (!bundle) return;
		const latest = [...bundle.purchases].sort((a, b) => b.purchasedAt - a.purchasedAt)[0];
		const volume = latest ? latest.volume : 0;
		if (volume <= 0) return;
		busy = itemId;
		try {
			await store.addPurchase({
				itemId,
				volume,
				price: null,
				purchasedAt: Date.now(),
				source: 'manual'
			});
		} finally {
			busy = null;
		}
	}
</script>

<h1 class="text-2xl font-semibold">買い物リスト</h1>
<p class="mt-1 mb-4 text-sm text-muted-foreground">
	購入推奨日に達した品目と、手動管理で在庫わずかの品目です(定期便で自動補充される品目は除く)。
</p>

{#if !store.loaded}
	<p class="text-muted-foreground">読み込み中…</p>
{:else if rows.length === 0}
	<p class="text-muted-foreground">いま買うべき品目はありません。</p>
{:else}
	<ul class="flex flex-col gap-3">
		{#each rows as row (row.item.id)}
			<li>
				<Card size="sm">
					<CardContent class="flex items-center gap-3">
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<div class="flex items-center gap-2">
								<a href={resolve('/items/[id]', { id: row.item.id })} class="font-semibold hover:underline">{row.item.name}</a>
								<StatusBadge status={row.status} />
							</div>
							{#if row.defaultProductLink}
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
								<a href={row.defaultProductLink.url} target="_blank" rel="noopener noreferrer" class="self-start text-sm underline underline-offset-4">購入先: {productLinkLabel(row.defaultProductLink)}</a>
							{/if}
							<div class="text-sm text-muted-foreground">
								{#if row.item.trackingMode === 'manual'}
									残り {formatQuantity(row.estimate.remainingClamped, row.item.unit)} ・ 最終確認 {formatDate(row.lastEventAt)}
								{:else}
									残量 {formatQuantity(row.estimate.remainingClamped, row.item.unit)} ・ 枯渇 {formatDepletion(
										row.estimate.depletionAt,
										store.now
									)}
								{/if}
							</div>
						</div>
						<Button onclick={() => boughtNow(row.item.id)} disabled={busy === row.item.id}>
							<Check />買った
						</Button>
					</CardContent>
				</Card>
			</li>
		{/each}
	</ul>
{/if}
