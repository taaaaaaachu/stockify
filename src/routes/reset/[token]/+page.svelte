<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardHeader } from '#lib/components/ui/card/index.js';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { isPasskeyCancel, resetWithPasskey } from '#lib/app/passkey.js';

	let { data, form } = $props();

	let passkeyName = $state('');
	let passkeyError = $state('');
	let busy = $state(false);

	async function registerPasskey(e: SubmitEvent) {
		e.preventDefault();
		passkeyError = '';
		busy = true;
		try {
			await resetWithPasskey(page.params.token!, passkeyName);
			await goto(resolve('/'), { refreshAll: true });
		} catch (err) {
			if (!isPasskeyCancel(err)) passkeyError = err instanceof Error ? err.message : 'パスキーを登録できませんでした。';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>ログイン方法の再設定 — Stockify</title></svelte:head>

<Card class="mx-auto my-8 max-w-md">
	<CardHeader>
		<h1 class="text-xl font-semibold">ログイン方法の再設定</h1>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if data.username === null}
			<p class="text-destructive">このリンクは使えません(期限切れ・使用済み・取り消し済み)。管理者に再発行を依頼してください。</p>
		{:else}
			<p class="text-sm text-muted-foreground">
				<b class="text-foreground">{data.username}</b> の新しいパスワードを設定するか、パスキーを登録してください。登録済みのパスキーはすべて削除され、ほかの端末のログインもすべてログアウトされます。
			</p>

			<h2 class="font-medium">新しいパスワードを設定</h2>
			<form method="POST" use:enhance class="flex flex-col gap-3">
				<input type="text" name="username" autocomplete="username" value={data.username} hidden readonly />
				<label class="grid gap-1.5 text-sm font-medium">
					新しいパスワード(8〜256文字)
					<Input name="password" type="password" autocomplete="new-password" minlength={8} maxlength={256} required />
				</label>
				<label class="grid gap-1.5 text-sm font-medium">
					新しいパスワード(確認)
					<Input name="confirmPassword" type="password" autocomplete="new-password" minlength={8} maxlength={256} required />
				</label>
				{#if form?.error}<p class="text-sm text-destructive">{form.error}</p>{/if}
				<Button type="submit">パスワードを設定してログイン</Button>
			</form>

			<h2 class="mt-3 font-medium">またはパスキーを登録</h2>
			<form onsubmit={registerPasskey} class="flex gap-2">
				<Input bind:value={passkeyName} placeholder="名前(例: iPhone)" maxlength={50} class="flex-1" />
				<Button type="submit" variant="outline" disabled={busy}>パスキーを登録</Button>
			</form>
			{#if passkeyError}<p class="text-sm text-destructive">{passkeyError}</p>{/if}
		{/if}
	</CardContent>
</Card>
