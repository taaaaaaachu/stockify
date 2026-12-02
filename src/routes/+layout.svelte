<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { version } from '$app/env';
	import { page } from '$app/state';
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { store } from '#lib/app/store.svelte.js';
	import PasswordChangeForm from '#lib/components/PasswordChangeForm.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';

	let { data, children } = $props();

	onMount(() => {
		if (!('serviceWorker' in navigator)) return;

		// ビルドごとにURLを変え、CDNに残った旧service-worker.jsを再利用させない。
		navigator.serviceWorker
			.register(`/service-worker.js?v=${encodeURIComponent(version)}`, {
				// SvelteKit 3 は Service Worker を ES モジュールとしてバンドルする。
				type: 'module'
			})
			.catch((error: unknown) => console.error('Service Workerの登録に失敗しました', error));
	});

	// 通信の回復時・アプリに戻ったときに、会員の未送信操作を送ってサーバーと揃える(ADR 0009)。
	onMount(() => {
		const sync = () => {
			if (document.visibilityState === 'visible') void store.sync();
		};
		window.addEventListener('online', sync);
		document.addEventListener('visibilitychange', sync);
		return () => {
			window.removeEventListener('online', sync);
			document.removeEventListener('visibilitychange', sync);
		};
	});

	function confirmLogout(e: SubmitEvent) {
		const message = `サーバーへ未送信の変更が ${store.pending} 件あります。ログアウトすると失われます。ログアウトしますか?`;
		if (store.pending > 0 && !confirm(message)) e.preventDefault();
	}

	// サーバーの認証・世帯コンテキストをストアへ反映(変化でリポジトリを選び直す)。
	$effect(() => {
		store.configure({
			user: data.user,
			households: data.households,
			activeHousehold: data.activeHousehold
		});
	});

	const nav = [
		{ href: '/', label: '在庫' },
		{ href: '/shopping', label: '買い物リスト' },
		{ href: '/subscriptions', label: '定期便' },
		{ href: '/settings', label: '設定' }
	] as const;

	async function switchHousehold(e: Event) {
		const id = (e.currentTarget as HTMLSelectElement).value;
		await fetch('/api/session/household', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ householdId: id })
		});
		await refreshAll();
	}
</script>

{#if !data.user?.mustChangePassword}
	<header class="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
		<div class="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
			<a href={resolve('/')} class="font-semibold">Stockify</a>
			<nav class="flex gap-3 text-sm">
				{#each nav as n (n.href)}
					<a
						href={resolve(n.href)}
						class={page.url.pathname === n.href
							? 'font-medium text-foreground'
							: 'text-muted-foreground hover:text-foreground'}
					>
						{n.label}
					</a>
				{/each}
			</nav>

			<div class="ml-auto flex items-center gap-2 text-sm">
				{#if data.user}
					{#if data.households.length > 0}
						<NativeSelect size="sm" onchange={switchHousehold} value={data.activeHousehold?.id} aria-label="世帯">
							{#each data.households as h (h.id)}
								<NativeSelectOption value={h.id}>{h.name}</NativeSelectOption>
							{/each}
						</NativeSelect>
					{/if}

					<a href={resolve('account')} class="text-muted-foreground hover:text-foreground">{data.user.username}</a>

					<form method="POST" action="/logout" onsubmit={confirmLogout}>
						<Button type="submit" variant="ghost" size="sm" class="text-muted-foreground">ログアウト</Button>
					</form>
				{:else}
					<Button href={resolve('login')} size="sm">ログイン</Button>
					<span class="text-muted-foreground">(ゲスト)</span>
				{/if}
			</div>
		</div>
	</header>
{/if}

<main class="mx-auto max-w-3xl p-4">
	{#if store.syncState !== 'synced' || store.pending > 0}
		<Alert role="status" class="mb-4 border-amber-600/50 text-amber-700 dark:text-amber-500">
			<AlertDescription class="text-inherit">
				<p>
					{#if store.syncState === 'auth'}
						ログインの有効期限が切れたため同期できません。
						<a href={resolve('login')} class="underline">ログインし直してください</a>。
					{:else if store.syncState === 'offline'}
						オフラインです。この端末に保存したデータを表示しています。
					{/if}
					{#if store.pending > 0}
						未送信の変更が {store.pending} 件あります(通信できるようになると自動で送信します)。
					{/if}
				</p>
			</AlertDescription>
		</Alert>
	{/if}
	{#if store.rejected.length > 0}
		<Alert role="alert" class="mb-4 border-amber-600/50 text-amber-700 dark:text-amber-500">
			<AlertTitle>次の変更はサーバーに反映できなかったため取り消しました。</AlertTitle>
			<AlertDescription class="text-inherit">
				<ul class="list-disc pl-5">
					{#each store.rejected as message, i (i)}
						<li>{message}</li>
					{/each}
				</ul>
				<Button type="button" variant="outline" size="sm" class="mt-1" onclick={() => store.dismissRejected()}>閉じる</Button>
			</AlertDescription>
		</Alert>
	{/if}
	<!-- リセットリンクは同じブラウザで別の人が開くことがあるので、強制変更中でも見せる(ADR 0011)。 -->
	{#if data.user?.mustChangePassword && !page.url.pathname.startsWith('/reset/')}
		<PasswordChangeForm forced={true} />
	{:else}
		{@render children()}
	{/if}
</main>
