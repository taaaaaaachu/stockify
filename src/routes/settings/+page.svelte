<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { normalizeNotifyMinute } from '#lib/notify-time.js';
	import { canManageMembers } from '#lib/rbac.js';
	import { store } from '#lib/app/store.svelte.js';
	import {
		pushSupported,
		pushConfigured,
		isSubscribed,
		enablePush,
		disablePush
	} from '#lib/app/push.js';

	let { data } = $props();

	let leadTime = $state('');
	// 世帯設定は owner だけが変更できる。ゲストは世帯を持たないので常に変更できる。
	const canEditSettings = $derived(!data.activeHousehold || canManageMembers(data.activeHousehold.role));
	let saved = $state(false);

	// 世帯ごとの通知ON/OFF。表示はサーバーデータ由来、保存後は refreshAll で再取得する。
	const notifyHouseholds = $derived(data.notifyHouseholds);
	let householdNotifyError = $state('');

	async function toggleHouseholdNotify(id: string, enabled: boolean) {
		householdNotifyError = '';
		try {
			const res = await fetch('/api/households/notify', {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ householdId: id, enabled })
			});
			if (!res.ok) householdNotifyError = '通知設定の保存に失敗しました。';
		} catch {
			householdNotifyError = '通知設定の保存に失敗しました。';
		} finally {
			// 成功・失敗どちらでもサーバー値へ表示を揃える(チェックボックスのずれを防ぐ)。
			await refreshAll();
		}
	}

	// ストア読込後に初期値を反映する。
	$effect(() => {
		if (store.loaded && leadTime === '') {
			leadTime = String(store.settings.defaultLeadTimeDays);
		}
	});

	async function save(e: SubmitEvent) {
		e.preventDefault();
		const value = leadTime.trim();
		if (value === '') return;
		const n = Number(value);
		if (!Number.isFinite(n) || n < 0) return;
		await store.setDefaultLeadTime(n);
		saved = true;
		setTimeout(() => saved = false, 1500);
	}

	// --- 通知 ---
	type PushState = 'loading' | 'unsupported' | 'unconfigured' | 'on' | 'off';
	let pushState = $state<PushState>('loading');
	let pushBusy = $state(false);
	let pushError = $state('');

	async function refreshPushState() {
		if (!pushSupported()) {
			pushState = 'unsupported';
			return;
		}
		if (!await pushConfigured()) {
			pushState = 'unconfigured';
			return;
		}
		pushState = await isSubscribed() ? 'on' : 'off';
	}

	onMount(refreshPushState);

	async function togglePush() {
		pushBusy = true;
		pushError = '';
		try {
			if (pushState === 'on') {
				await disablePush();
			} else {
				const ok = await enablePush();
				if (!ok) pushError = '通知の許可が得られませんでした。';
			}
			await refreshPushState();
		} catch (e) {
			pushError = e instanceof Error ? e.message : '通知の設定に失敗しました。';
		} finally {
			pushBusy = false;
		}
	}

	// --- 通知時刻(15分刻み) ---
	function minuteToTime(m: number): string {
		const h = String(Math.floor(m / 60)).padStart(2, '0');
		const min = String(m % 60).padStart(2, '0');
		return `${h}:${min}`;
	}
	// input[type=time] の "HH:MM" 現在値(ユーザー設定)。
	const notifyTime = $derived(
		minuteToTime(normalizeNotifyMinute(store.user?.notifyMinuteOfDay ?? 540))
	);
	let notifyTimeSaved = $state(false);

	async function changeNotifyTime(e: Event) {
		const [h, m] = (e.currentTarget as HTMLInputElement).value.split(':').map(Number);
		if (Number.isNaN(h) || Number.isNaN(m)) return;
		const minuteOfDay = normalizeNotifyMinute(h * 60 + m);
		const response = await fetch('/api/notify-time', {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ minuteOfDay })
		});
		if (!response.ok) return;
		await refreshAll();
		notifyTimeSaved = true;
		setTimeout(() => notifyTimeSaved = false, 1500);
	}
</script>

<h1 class="mb-4 text-2xl font-semibold">設定</h1>

{#if !store.loaded}
	<p class="text-muted-foreground">読み込み中…</p>
{:else}
	<div class="flex flex-col gap-4">
		<Card>
			<CardHeader>
				<CardTitle>リードタイム</CardTitle>
			</CardHeader>
			<CardContent>
				<form onsubmit={save} class="flex max-w-xs flex-col gap-3">
					<label class="grid gap-1.5 text-sm font-medium">
						リードタイム既定値(日)
						<Input bind:value={leadTime} type="number" step="any" min="0" disabled={!canEditSettings} />
						<small class="font-normal text-muted-foreground"
							>購入推奨日 = 枯渇予想日 − この日数。品目ごとに上書きできます。{#if !canEditSettings}世帯の owner だけが変更できます。{/if}</small
						>
					</label>
					<div class="flex items-center gap-3">
						<Button type="submit" disabled={!canEditSettings}>保存</Button>
						{#if saved}<span class="text-sm text-green-600">保存しました</span>{/if}
					</div>
				</form>
			</CardContent>
		</Card>

		<Card>
			<CardHeader>
				<CardTitle>購入リマインド通知</CardTitle>
			</CardHeader>
			<CardContent class="flex flex-col gap-3">
				{#if !store.user}
					<p class="text-sm text-muted-foreground">
						通知は会員モードで使えます。
						<a href={resolve('login')} class="underline">ログイン</a>
						してください。
					</p>
				{:else if pushState === 'loading'}
					<p class="text-muted-foreground">確認中…</p>
				{:else if pushState === 'unsupported'}
					<p class="text-sm text-muted-foreground">この端末/ブラウザは通知に対応していません。</p>
				{:else if pushState === 'unconfigured'}
					<p class="text-sm text-muted-foreground">
						サーバーで通知が設定されていません(VAPID 未設定)。
					</p>
				{:else}
					<p class="text-sm text-muted-foreground">
						購入推奨日に達した品目を、アプリを開いていなくても通知します。
					</p>
					<div class="flex items-center gap-3">
						<Button onclick={togglePush} disabled={pushBusy} variant={pushState === 'on' ? 'destructive' : 'default'}
							>{pushState === 'on' ? '通知をオフにする' : '通知をオンにする'}</Button
						>
						<span class="text-sm text-muted-foreground">現在: {pushState === 'on' ? 'オン' : 'オフ'}</span>
					</div>

					<div class="flex flex-col gap-1">
						<label class="grid max-w-48 gap-1.5 text-sm font-medium">
							通知する時刻
							<Input
								type="time"
								step="900"
								value={notifyTime}
								onchange={changeNotifyTime}
								class="appearance-none [&::-webkit-date-and-time-value]:text-left"
							/>
							<small class="font-normal text-muted-foreground"
								>15分刻み。この時刻ごろに、買うべき品目があれば通知します。</small
							>
						</label>
						{#if notifyTimeSaved}<span class="text-sm text-green-600">保存しました</span>{/if}
					</div>

					{#if notifyHouseholds.length >= 2}
						<div class="flex flex-col gap-2">
							<span class="text-sm font-medium">世帯ごとの通知</span>
							<small class="text-muted-foreground">
								属している世帯ごとに通知の受け取りを切り替えられます。オフにした世帯の品目は通知に含まれません。
							</small>
							<ul class="flex flex-col gap-2">
								{#each notifyHouseholds as h (h.id)}
									<li class="flex items-center gap-2">
										<Checkbox
											id="notify-{h.id}"
											checked={h.notifyEnabled}
											onCheckedChange={(checked) => toggleHouseholdNotify(h.id, checked)}
										/>
										<Label for="notify-{h.id}" class="font-normal">{h.name}</Label>
									</li>
								{/each}
							</ul>
							{#if householdNotifyError}
								<p class="text-sm text-destructive">{householdNotifyError}</p>
							{/if}
						</div>
					{/if}
				{/if}
				{#if pushError}<p class="text-sm text-destructive">{pushError}</p>{/if}
			</CardContent>
		</Card>
	</div>
{/if}
