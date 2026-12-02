<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { refreshAll } from '$app/navigation';
	import {
		ApiError,
		REAUTH_REQUIRED,
		addPasskey,
		api,
		isPasskeyCancel,
		reauthenticate,
		withPasskeyReauth
	} from '#lib/app/passkey.js';

	/** hasPassword=false はパスキーのみの会員。現在のパスワードの代わりにパスキーで本人確認して設定する。 */
	let { forced = false, hasPassword = true }: { forced?: boolean; hasPassword?: boolean } = $props();
	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let passkeyName = $state('');
	let busy = $state(false);
	let errorMessage = $state('');
	let successMessage = $state('');
	/** 強制変更でログインから時間が経っていたとき、一時パスワードで本人確認してから再実行する操作(ADR 0011)。 */
	let pending = $state<{ action: () => Promise<unknown>; success: string } | null>(null);
	let temporaryPassword = $state('');

	async function run(action: () => Promise<unknown>, success: string) {
		errorMessage = '';
		successMessage = '';
		busy = true;
		try {
			await action();
			currentPassword = '';
			newPassword = '';
			confirmPassword = '';
			passkeyName = '';
			successMessage = success;
			await refreshAll();
		} catch (err) {
			if (forced && err instanceof ApiError && err.status === REAUTH_REQUIRED) pending = { action, success };
			else if (!isPasskeyCancel(err)) errorMessage = err instanceof Error ? err.message : 'パスワードの変更に失敗しました。';
		} finally {
			busy = false;
		}
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const body = JSON.stringify({ currentPassword, newPassword, confirmPassword });
		const call = () => api('/api/account/password', { method: 'POST', body });
		// 強制変更中はパスキーを持たないので、本人確認は一時パスワードで行う。
		void run(forced ? call : () => withPasskeyReauth(call), hasPassword ? 'パスワードを変更しました。' : 'パスワードを設定しました。');
	}

	function registerPasskey(e: SubmitEvent) {
		e.preventDefault();
		const name = passkeyName;
		void run(() => addPasskey(name), 'パスキーを登録しました。');
	}

	async function confirmIdentity(e: SubmitEvent) {
		e.preventDefault();
		if (!pending) return;
		const retry = pending;
		errorMessage = '';
		try {
			await reauthenticate(temporaryPassword);
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : '本人確認できませんでした。';
			return;
		}
		pending = null;
		temporaryPassword = '';
		await run(retry.action, retry.success);
	}
</script>

<Card class={forced ? 'mx-auto my-12 max-w-md' : 'mb-4'}>
	<CardHeader>
		<CardTitle class={forced ? 'text-xl' : ''}>{hasPassword ? 'パスワードの変更' : 'パスワードの設定'}</CardTitle>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if forced}
			<p class="text-amber-700 dark:text-amber-500">
				管理者が発行した一時パスワードです。続けるには新しいパスワードへ変更するか、パスキーを登録してください。
			</p>
			{#if pending}
				<form onsubmit={confirmIdentity} class="flex flex-col gap-2 rounded-lg border p-3">
					<span class="text-sm text-muted-foreground">ログインから時間が経ったため、一時パスワードで本人確認してください。</span>
					<Input bind:value={temporaryPassword} type="password" autocomplete="current-password" placeholder="一時パスワード" required />
					<Button type="submit" disabled={busy}>確認して続ける</Button>
				</form>
			{/if}
		{:else if !hasPassword}
			<p class="text-sm text-muted-foreground">
				いまはパスキーでのみログインできます。パスワードを設定すると、パスワードでもログインできるようになります。
			</p>
		{/if}
		<form onsubmit={submit} class="flex flex-col gap-3">
			{#if !forced && hasPassword}
				<label class="grid gap-1.5 text-sm font-medium">
					現在のパスワード
					<Input bind:value={currentPassword} type="password" autocomplete="current-password" required />
				</label>
			{/if}
			<label class="grid gap-1.5 text-sm font-medium">
				新しいパスワード(8〜256文字)
				<Input bind:value={newPassword} type="password" autocomplete="new-password" minlength={8} maxlength={256} required />
			</label>
			<label class="grid gap-1.5 text-sm font-medium">
				新しいパスワード(確認)
				<Input bind:value={confirmPassword} type="password" autocomplete="new-password" minlength={8} maxlength={256} required />
			</label>
			<Button type="submit" disabled={busy} class={forced ? '' : 'self-start'}>{hasPassword ? 'パスワードを変更' : 'パスワードを設定'}</Button>
		</form>
		{#if forced}
			<h3 class="mt-3 font-medium">またはパスキーを登録</h3>
			<p class="text-sm text-muted-foreground">パスキーを登録すると一時パスワードは削除され、パスキーでログインするようになります。</p>
			<form onsubmit={registerPasskey} class="flex gap-2">
				<Input bind:value={passkeyName} placeholder="名前(例: iPhone)" maxlength={50} class="flex-1" />
				<Button type="submit" variant="outline" disabled={busy}>パスキーを登録</Button>
			</form>
		{/if}
		{#if errorMessage}<p class="text-sm text-destructive">{errorMessage}</p>{/if}
		{#if successMessage}<p class="text-sm text-green-600">{successMessage}</p>{/if}
		{#if forced}
			<form method="POST" action="/logout" class="text-center">
				<Button type="submit" variant="ghost" class="text-muted-foreground">ログアウト</Button>
			</form>
		{/if}
	</CardContent>
</Card>
