<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Card, CardContent } from '#lib/components/ui/card/index.js';
	import Plus from '@lucide/svelte/icons/plus';
	import { resolve } from '$app/paths';
	import { store } from '#lib/app/store.svelte.js';
	import { buildDashboard, filterByMode } from '#lib/domain/dashboard.js';
	import { formatDate, formatDepletion, formatQuantity } from '#lib/format.js';
	import StatusBadge from '#lib/components/StatusBadge.svelte';
	import ModeBadge from '#lib/components/ModeBadge.svelte';
	import RemainingBar from '#lib/components/RemainingBar.svelte';
	import { productLinkLabel } from '#lib/productLinks.js';

	const rows = $derived(buildDashboard(store.bundles, store.settings, store.now));
	const modes = [
		{ value: 'all', label: 'すべて' },
		{ value: 'estimated', label: '推定' },
		{ value: 'manual', label: '手動' }
	] as const;
	let mode = $state<(typeof modes)[number]['value']>('all');
	const shown = $derived(filterByMode(rows, mode));
</script>

<div class="mb-4 flex items-center justify-between">
	<h1 class="text-2xl font-semibold">在庫</h1>
	<Button href={resolve('items/new')}><Plus />品目を追加</Button>
</div>

{#if !store.loaded}
	<p class="text-muted-foreground">読み込み中…</p>
{:else if rows.length === 0}
	<p class="text-muted-foreground">
		まだ品目がありません。「＋ 品目を追加」から最初の詰替え・消耗品を登録してください。
	</p>
{:else}
	<div role="group" aria-label="管理モードで絞り込み" class="mb-3 flex gap-2">
		{#each modes as m (m.value)}
			<Button
				type="button"
				size="sm"
				variant={mode === m.value ? 'default' : 'outline'}
				class="rounded-full"
				aria-pressed={mode === m.value}
				onclick={() => (mode = m.value)}
			>
				{m.label}
			</Button>
		{/each}
	</div>
	{#if shown.length === 0}
		<p class="text-muted-foreground">該当する品目がありません。</p>
	{/if}
	<ul class="flex flex-col gap-3">
		{#each shown as row (row.item.id)}
			<li>
				<Card size="sm">
					<CardContent class="flex flex-col gap-2">
						<div class="flex items-center gap-2">
							<a href={resolve('/items/[id]', { id: row.item.id })} class="font-semibold hover:underline">{row.item.name}</a>
							{#if row.item.category}
								<span class="text-xs text-muted-foreground">{row.item.category}</span>
							{/if}
							<ModeBadge mode={row.item.trackingMode} />
							{#if row.hasActiveSubscription}
								<Badge variant="secondary">定期便</Badge>
							{/if}
							<span class="ml-auto"><StatusBadge status={row.status} /></span>
						</div>
						{#if row.defaultProductLink}
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
							<a href={row.defaultProductLink.url} target="_blank" rel="noopener noreferrer" class="self-start text-sm underline underline-offset-4">購入先: {productLinkLabel(row.defaultProductLink)}</a>
						{/if}
						<RemainingBar fraction={row.remainingFraction} status={row.status} />
						<div class="flex justify-between text-sm text-muted-foreground">
							{#if row.item.trackingMode === 'manual'}
								<!-- 手動モードは推定しないので、実数の残りと最終確認日だけ(ADR 0013)。 -->
								<span>残り {formatQuantity(row.estimate.remainingClamped, row.item.unit)}</span>
								<span>最終確認 {formatDate(row.lastEventAt)}</span>
							{:else}
								<span>残量 {formatQuantity(row.estimate.remainingClamped, row.item.unit)}</span>
								<span>枯渇 {formatDepletion(row.estimate.depletionAt, store.now)}</span>
							{/if}
						</div>
					</CardContent>
				</Card>
			</li>
		{/each}
	</ul>
{/if}
