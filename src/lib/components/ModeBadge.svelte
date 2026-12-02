<script lang="ts">
	import type { TrackingMode } from '#lib/types.js';
	import { Badge } from '#lib/components/ui/badge/index.js';

	// 手動管理モード(ADR 0013)の品目だけに付ける。推定モードは既定なので表示しない。
	let { mode }: { mode: TrackingMode } = $props();
</script>

{#if mode === 'manual'}
	<Badge variant="outline" class="text-muted-foreground" title="推定せず、使用・購入・補正の実数で残量を管理しています"
		>手動</Badge
	>
{/if}
