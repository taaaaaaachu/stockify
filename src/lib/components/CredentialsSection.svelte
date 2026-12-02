<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import ReauthPrompt from './ReauthPrompt.svelte';
	import { refreshAll } from '$app/navigation';
	import { formatDate } from '#lib/format.js';
	import {
		ApiError,
		REAUTH_REQUIRED,
		addPasskey,
		deletePasskey,
		isPasskeyCancel,
		reauthenticate,
		removeOwnPassword,
		renamePasskey,
		reauthErrorMessage
	} from '#lib/app/passkey.js';

	interface Credentials {
		hasPassword: boolean;
		passkeys: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[];
	}
	let { credentials: creds }: { credentials: Credentials } = $props();

	/** パスワードなしで最後の1つなら、そのパスキーは消せない。 */
	const lastPasskeyLocked = $derived(!creds.hasPassword && creds.passkeys.length <= 1);

	let errorMessage = $state('');
	let notice = $state('');
	let busy = $state(false);
	let newPasskeyName = $state('');

	/** 本人確認が要ると言われた操作。確認できたら再実行する。 */
	let pending = $state<{ action: () => Promise<unknown>; done: string } | null>(null);

	/** 操作を実行して画面を更新する。428 なら本人確認を挟んでから再実行する。 */
	async function run(action: () => Promise<unknown>, done: string): Promise<boolean> {
		errorMessage = '';
		notice = '';
		busy = true;
		try {
			await action();
			await refreshAll();
			notice = done;
			return true;
		} catch (err) {
			if (err instanceof ApiError && err.status === REAUTH_REQUIRED) pending = { action, done };
			else if (!isPasskeyCancel(err)) errorMessage = err instanceof Error ? err.message : '操作に失敗しました。';
			return false;
		} finally {
			busy = false;
		}
	}

	async function confirmIdentity(password?: string) {
		if (!pending) return;
		const { action, done } = pending;
		errorMessage = '';
		busy = true;
		try {
			await reauthenticate(password);
		} catch (err) {
			errorMessage = reauthErrorMessage(err) ?? errorMessage;
			return;
		} finally {
			busy = false;
		}
		pending = null;
		await run(action, done);
	}

	async function onAddPasskey(e: SubmitEvent) {
		e.preventDefault();
		const name = newPasskeyName;
		if (await run(() => addPasskey(name), 'パスキーを追加しました。')) newPasskeyName = '';
	}

	function onRename(id: string, current: string) {
		const name = window.prompt('パスキーの名前', current);
		if (name === null || name.trim() === current) return;
		run(() => renamePasskey(id, name), 'パスキーの名前を変更しました。');
	}

	function onDeletePasskey(id: string, name: string) {
		if (!window.confirm(`パスキー「${name}」を削除しますか?\nこの端末以外のログインはすべてログアウトされます。`)) return;
		run(() => deletePasskey(id), 'パスキーを削除しました。');
	}

	function onRemovePassword() {
		if (!window.confirm('パスワードを削除して、パスキーでしかログインできないようにしますか?\nこの端末以外のログインはすべてログアウトされます。')) return;
		run(removeOwnPassword, 'パスワードを削除しました。今後はパスキーでログインしてください。');
	}

</script>

<Card class="mb-4">
	<CardHeader>
		<CardTitle>パスキー</CardTitle>
		<CardDescription>指紋・顔認証などで、パスワードを入力せずにログインできます。</CardDescription>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if pending}
			<ReauthPrompt
				hasPassword={creds.hasPassword}
				hasPasskey={creds.passkeys.length > 0}
				{busy}
				message="ログイン方法を変更するため、本人確認をしてください。"
				onconfirm={confirmIdentity}
				oncancel={() => (pending = null)}
			/>
		{/if}

		{#if creds.passkeys.length > 0}
			<ul class="flex flex-col divide-y">
				{#each creds.passkeys as pk (pk.id)}
					<li class="flex flex-wrap items-center gap-2 py-2">
						<span class="flex flex-col">
							<span>{pk.name}</span>
							<span class="text-xs text-muted-foreground">登録 {formatDate(pk.createdAt)} ・ 最終使用 {pk.lastUsedAt ? formatDate(pk.lastUsedAt) : '未使用'}</span>
						</span>
						<span class="ml-auto flex gap-2">
							<Button type="button" variant="outline" size="sm" disabled={busy} onclick={() => onRename(pk.id, pk.name)}>名前変更</Button>
							<Button
								type="button"
								variant="destructive"
								size="sm"
								disabled={busy || lastPasskeyLocked}
								title={lastPasskeyLocked ? 'パスワードがないため、最後のパスキーは削除できません' : undefined}
								onclick={() => onDeletePasskey(pk.id, pk.name)}>削除</Button
							>
						</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-muted-foreground">まだ登録されていません。</p>
		{/if}
		<form onsubmit={onAddPasskey} class="flex gap-2">
			<Input bind:value={newPasskeyName} placeholder="名前(例: iPhone)" maxlength={50} class="flex-1" />
			<Button type="submit" disabled={busy}>パスキーを追加</Button>
		</form>

		{#if creds.hasPassword}
			<h3 class="mt-2 font-medium">パスワードの削除</h3>
			{#if creds.passkeys.length > 0}
				<p class="text-sm text-muted-foreground">パスワードを削除すると、パスキーでしかログインできなくなります。</p>
				<Button type="button" variant="destructive" disabled={busy} onclick={onRemovePassword} class="self-start">パスワードを削除</Button>
			{:else}
				<p class="text-sm text-muted-foreground">パスワードを削除するには、先にパスキーを登録してください。</p>
			{/if}
		{/if}

		{#if errorMessage}<p class="text-sm text-destructive">{errorMessage}</p>{/if}
		{#if notice}<p class="text-sm text-green-600">{notice}</p>{/if}
	</CardContent>
</Card>
