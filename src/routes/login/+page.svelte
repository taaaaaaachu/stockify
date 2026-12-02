<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardHeader } from '#lib/components/ui/card/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { browserSupportsWebAuthnAutofill } from '@simplewebauthn/browser';
	import { loginWithPasskey, isPasskeyCancel } from '#lib/app/passkey.js';
	let { form, data } = $props();

	let passkeyError = $state('');
	let busy = $state(false);

	async function passkeyLogin(useBrowserAutofill: boolean) {
		try {
			await loginWithPasskey(useBrowserAutofill);
			// 戻り先(OAuth の同意画面など)はアプリ内のルートとは限らないので、ページごと読み込む。
			if (data.next === '/') await goto(resolve('/'), { refreshAll: true });
			else location.assign(data.next);
		} catch (err) {
			if (isPasskeyCancel(err)) return;
			passkeyError = err instanceof Error ? err.message : 'パスキーでログインできませんでした。';
		}
	}

	async function onPasskeyButton() {
		passkeyError = '';
		busy = true;
		await passkeyLogin(false);
		busy = false;
	}

	// ユーザー名欄のオートフィルにパスキーを出す(対応ブラウザのみ)。
	onMount(async () => {
		if (await browserSupportsWebAuthnAutofill()) passkeyLogin(true);
	});
</script>

<Card class="mx-auto mt-8 max-w-sm">
	<CardHeader>
		<h1 class="text-xl font-semibold">ログイン</h1>
	</CardHeader>
	<CardContent class="flex flex-col gap-4">
		{#if data.deleted}<p class="text-sm text-green-600">アカウントを削除しました。</p>{/if}

		<div class="flex flex-col gap-2">
			<Button type="button" size="lg" onclick={onPasskeyButton} disabled={busy}>
				<KeyRound />{busy ? '確認中…' : 'パスキーでログイン'}
			</Button>
			{#if passkeyError}<p class="text-sm text-destructive">{passkeyError}</p>{/if}
		</div>

		<div class="flex items-center gap-2 text-xs text-muted-foreground">
			<Separator class="flex-1" />または パスワードでログイン<Separator class="flex-1" />
		</div>

		<form method="POST" use:enhance class="flex flex-col gap-3">
			<label class="grid gap-1.5 text-sm font-medium">
				ユーザー名
				<Input name="username" value={form?.username ?? ''} required autocomplete="username webauthn" />
			</label>
			<label class="grid gap-1.5 text-sm font-medium">
				パスワード
				<Input name="password" type="password" required autocomplete="current-password" />
			</label>

			{#if form?.error}<p class="text-sm text-destructive">{form.error}</p>{/if}

			<Button type="submit" variant="outline" size="lg">ログイン</Button>

			<a href={resolve('register')} class="text-sm text-muted-foreground underline-offset-4 hover:underline">アカウント登録はこちら</a>
		</form>
	</CardContent>
</Card>
