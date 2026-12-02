<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';

	/** 本人確認(パスキーかパスワード)を求める欄。確認そのものは呼び出し側が行う。 */
	let {
		hasPassword,
		hasPasskey,
		busy = false,
		message,
		onconfirm,
		oncancel
	}: {
		hasPassword: boolean;
		hasPasskey: boolean;
		busy?: boolean;
		message: string;
		onconfirm: (password?: string) => void;
		oncancel?: () => void;
	} = $props();

	let password = $state('');
</script>

<div class="mb-3 flex flex-col gap-2 rounded-lg border border-amber-600/50 p-3">
	<b class="text-sm">本人確認</b>
	<span class="text-sm text-muted-foreground">{message}</span>
	{#if hasPasskey}
		<Button type="button" disabled={busy} onclick={() => onconfirm()} class="self-start">パスキーで確認</Button>
	{/if}
	{#if hasPassword}
		<form onsubmit={(e) => (e.preventDefault(), onconfirm(password))} class="flex gap-2">
			<Input type="password" bind:value={password} placeholder="現在のパスワード" autocomplete="current-password" required class="flex-1" />
			<Button type="submit" variant="outline" disabled={busy}>パスワードで確認</Button>
		</form>
	{/if}
	{#if oncancel}
		<Button type="button" variant="link" onclick={oncancel} class="h-auto self-start p-0 text-muted-foreground">やめる</Button>
	{/if}
</div>
