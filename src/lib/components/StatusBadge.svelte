<script lang="ts">
	import type { StockStatus } from '#lib/domain/dashboard.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { statusBg, statusLabel } from './stockStatus.js';

	let { status }: { status: StockStatus } = $props();
</script>

<Badge class="{statusBg[status]} text-white">{statusLabel[status]}</Badge>
