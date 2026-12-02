<script lang="ts">
	import type { StockStatus } from '#lib/domain/dashboard.js';
	import { statusBg } from './stockStatus.js';

	let {
		fraction,
		status
	}: { fraction: number | null; status: StockStatus } = $props();

	const pct = $derived(fraction === null ? 0 : Math.round(fraction * 100));
</script>

<div class="h-2 overflow-hidden rounded-full bg-muted" title={fraction === null ? '推定中' : `${pct}%`}>
	{#if fraction !== null}
		<div class="h-full {statusBg[status]}" style:width="{pct}%"></div>
	{/if}
</div>
