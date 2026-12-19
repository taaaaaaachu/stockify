<script lang="ts">
	import type { TrajectoryPoint } from '#lib/domain/trajectory.js';
	import {
		clampWindow,
		clipTrajectory,
		panWindow,
		presetWindow,
		trajectoryBounds,
		zoomWindow,
		type ChartPreset,
		type ChartWindow
	} from '#lib/domain/chartWindow.js';
	import { formatAxisTime } from '#lib/format.js';
	import { Button } from '#lib/components/ui/button/index.js';

	let { points, unit }: { points: TrajectoryPoint[]; unit: string } = $props();

	const W = 640;
	const H = 180;
	const PAD = 28;

	const PRESETS: { value: ChartPreset; label: string }[] = [
		{ value: '1h', label: '1時間' },
		{ value: '1d', label: '1日' },
		{ value: '1w', label: '1週間' },
		{ value: '1m', label: '1ヶ月' },
		{ value: 'all', label: '全期間' }
	];

	/** 選択中のプリセット。ジェスチャーで範囲を動かすと null(カスタム)になる。 */
	let preset = $state<ChartPreset | null>('all');
	/** カスタム時の範囲。 */
	let custom = $state<ChartWindow | null>(null);

	const bounds = $derived(points.length >= 2 ? trajectoryBounds(points) : null);

	// プリセット中は軌跡の末尾(現在)に追従させるため、範囲は都度プリセットから求める。
	const win = $derived.by((): ChartWindow | null => {
		if (bounds === null) return null;
		if (preset !== null || custom === null) return presetWindow(preset ?? 'all', bounds);
		return clampWindow(custom, bounds);
	});

	const view = $derived.by(() => {
		if (win === null) return null;
		const visible = clipTrajectory(points, win);
		const vMax = Math.max(...visible.map((p) => p.remaining), 1);
		const tSpan = win.end - win.start || 1;

		const x = (t: number) => PAD + ((t - win.start) / tSpan) * (W - 2 * PAD);
		const y = (v: number) => H - PAD - (v / vMax) * (H - 2 * PAD);

		const path = visible.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t)},${y(p.remaining)}`).join(' ');
		return { vMax, path, span: win.end - win.start };
	});

	function selectPreset(p: ChartPreset) {
		preset = p;
		custom = null;
	}

	function setCustom(next: ChartWindow) {
		if (win !== null && next.start === win.start && next.end === win.end) return;
		// 縮小しきって全体に戻ったら「全期間」の選択に戻す。
		if (bounds !== null && next.start === bounds.start && next.end === bounds.end) {
			selectPreset('all');
			return;
		}
		preset = null;
		custom = next;
	}

	let svg = $state<SVGSVGElement>();

	/** 画面の x 座標(clientX)を、描画領域の左端 0〜右端 1 の割合にする。 */
	function fractionAt(clientX: number): number {
		if (!svg) return 0.5;
		const rect = svg.getBoundingClientRect();
		const vx = ((clientX - rect.left) / rect.width) * W;
		return (vx - PAD) / (W - 2 * PAD);
	}

	/** 描画領域の幅(CSS ピクセル)。 */
	function plotWidthPx(): number {
		if (!svg) return 1;
		return (svg.getBoundingClientRect().width * (W - 2 * PAD)) / W;
	}

	function timeAt(clientX: number, w: ChartWindow): number {
		const f = Math.min(Math.max(fractionAt(clientX), 0), 1);
		return w.start + f * (w.end - w.start);
	}

	// 押されているポインター(指・マウス)の最新位置。描画には使わないのでリアクティブにしない。
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const pointers = new Map<number, { x: number; y: number }>();

	function onPointerDown(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		try {
			svg?.setPointerCapture(e.pointerId);
		} catch {
			// 取り込めなくても(既に離れたポインターなど)ジェスチャー自体は続けられる。
		}
	}

	function onPointerMove(e: PointerEvent) {
		const prev = pointers.get(e.pointerId);
		if (!prev || win === null || bounds === null) return;
		const next = { x: e.clientX, y: e.clientY };

		if (pointers.size >= 2) {
			// ピンチ: 2本の指の間隔の比で拡大縮小し、中点を中心にする。
			const [a, b] = [...pointers.entries()].slice(0, 2);
			const other = a[0] === e.pointerId ? b[1] : a[1];
			const prevDist = Math.hypot(prev.x - other.x, prev.y - other.y);
			const nextDist = Math.hypot(next.x - other.x, next.y - other.y);
			pointers.set(e.pointerId, next);
			if (prevDist < 1 || nextDist < 1) return;
			const prevMid = (prev.x + other.x) / 2;
			const nextMid = (next.x + other.x) / 2;
			// 中点の移動ぶんのパンも合わせて、指の下の時刻がずれないようにする。
			const panned = panWindow(
				win,
				-((nextMid - prevMid) / plotWidthPx()) * (win.end - win.start),
				bounds
			);
			setCustom(zoomWindow(panned, prevDist / nextDist, timeAt(nextMid, panned), bounds));
			return;
		}

		// 1本指・マウスドラッグ: 横パン(全期間表示中は動かない)。
		pointers.set(e.pointerId, next);
		const dx = next.x - prev.x;
		if (dx === 0) return;
		setCustom(panWindow(win, -(dx / plotWidthPx()) * (win.end - win.start), bounds));
	}

	function onPointerUp(e: PointerEvent) {
		pointers.delete(e.pointerId);
	}

	// ホイールでのズーム。ページのスクロールを止めるため passive: false で登録する。
	$effect(() => {
		const el = svg;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			if (win === null || bounds === null || e.deltaY === 0) return;
			e.preventDefault();
			setCustom(zoomWindow(win, Math.exp(e.deltaY * 0.002), timeAt(e.clientX, win), bounds));
		};
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});
</script>

{#if view === null || win === null}
	<p class="text-sm text-muted-foreground">履歴を描くにはもう少しデータが必要です。</p>
{:else}
	<div class="flex flex-col gap-2">
		<div class="flex flex-wrap gap-1" role="group" aria-label="表示範囲">
			{#each PRESETS as p (p.value)}
				<Button
					type="button"
					size="xs"
					variant={preset === p.value ? 'default' : 'outline'}
					aria-pressed={preset === p.value}
					onclick={() => selectPreset(p.value)}>{p.label}</Button
				>
			{/each}
		</div>
		<svg
			bind:this={svg}
			viewBox="0 0 {W} {H}"
			class="h-auto w-full cursor-grab select-none active:cursor-grabbing"
			style="touch-action: pan-y"
			role="img"
			aria-label="残量推移(ピンチやホイールで拡大縮小、ドラッグで移動)"
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerUp}
			onpointercancel={onPointerUp}
		>
			<!-- 軸 -->
			<line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} class="stroke-border" />
			<line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} class="stroke-border" />
			<!-- 残量ライン -->
			<path d={view.path} fill="none" class="stroke-primary" stroke-width="2" />
			<!-- ラベル -->
			<text x={PAD} y={PAD - 8} font-size="11" class="fill-muted-foreground"
				>{Math.round(view.vMax)} {unit}</text
			>
			<text x={PAD} y={H - 8} font-size="11" class="fill-muted-foreground"
				>{formatAxisTime(win.start, view.span)}</text
			>
			<text x={W - PAD} y={H - 8} font-size="11" class="fill-muted-foreground" text-anchor="end"
				>{formatAxisTime(win.end, view.span)}</text
			>
		</svg>
	</div>
{/if}
