<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardDescription, CardHeader } from '#lib/components/ui/card/index.js';
	import { RadioGroup, RadioGroupItem } from '#lib/components/ui/radio-group/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { signupWithPasskey, isPasskeyCancel } from '#lib/app/passkey.js';
	let { data, form } = $props();

	let method = $state<'passkey' | 'password'>('passkey');
	let passkeyError = $state('');
	let busy = $state(false);

	/** パスキーで登録する場合はフォームアクションを送らず API で登録する(世帯の扱いは同じ)。 */
	const submit: SubmitFunction = ({ cancel, formData }) => {
		if (method !== 'passkey') return;
		cancel();
		signup(formData);
	};

	async function signup(fd: FormData) {
		passkeyError = '';
		busy = true;
		try {
			await signupWithPasskey({
				username: String(fd.get('username') ?? ''),
				invite: String(fd.get('invite') ?? ''),
				household: String(fd.get('household') ?? '')
			});
			await goto(resolve('/'), { refreshAll: true });
		} catch (err) {
			if (!isPasskeyCancel(err)) passkeyError = err instanceof Error ? err.message : '登録に失敗しました。';
		} finally {
			busy = false;
		}
	}
</script>

<Card class="mx-auto mt-8 max-w-sm">
	<CardHeader>
		<h1 class="text-xl font-semibold">アカウント登録</h1>
		{#if !data.requireInvite}
			<CardDescription>最初のユーザーです。あなたがインスタンス管理者になり、最初の世帯が作られます。</CardDescription>
		{/if}
	</CardHeader>
	<CardContent>
		<form method="POST" use:enhance={submit} class="flex flex-col gap-3">
			<label class="grid gap-1.5 text-sm font-medium">
				ユーザー名
				<Input name="username" value={form?.username ?? ''} required autocomplete="username" />
			</label>
			<fieldset class="flex flex-col gap-2">
				<legend class="mb-2 text-sm font-medium">ログイン方法</legend>
				<RadioGroup bind:value={method}>
					<div class="flex items-center gap-2">
						<RadioGroupItem value="passkey" id="method-passkey" />
						<Label for="method-passkey" class="font-normal">パスキー(指紋・顔認証など)</Label>
					</div>
					<div class="flex items-center gap-2">
						<RadioGroupItem value="password" id="method-password" />
						<Label for="method-password" class="font-normal">パスワード</Label>
					</div>
				</RadioGroup>
			</fieldset>
			{#if method === 'password'}
				<label class="grid gap-1.5 text-sm font-medium">
					パスワード
					<Input name="password" type="password" required autocomplete="new-password" />
				</label>
			{:else}
				<small class="text-muted-foreground">登録後、アカウント画面からパスワードやほかの端末のパスキーも追加できます。</small>
			{/if}
			{#if data.requireInvite && data.invite}
				<input type="hidden" name="invite" value={data.invite.code} />
				<p class="text-sm">登録すると世帯「{data.invite.householdName}」に参加します。</p>
			{:else if data.requireInvite}
				<label class="grid gap-1.5 text-sm font-medium">
					招待コード
					<Input name="invite" required />
					<small class="font-normal text-muted-foreground">招かれた世帯にメンバーとして参加します。</small>
				</label>
			{:else}
				<label class="grid gap-1.5 text-sm font-medium">
					最初の世帯名
					<Input name="household" placeholder="自宅" />
				</label>
			{/if}

			{#if form?.error}
				<p class="text-sm text-destructive">{form.error}</p>
			{/if}

			{#if passkeyError}
				<p class="text-sm text-destructive">{passkeyError}</p>
			{/if}

			<Button type="submit" size="lg" disabled={busy}>{busy ? '確認中…' : '登録する'}</Button>

			<a href={resolve('login')} class="text-sm text-muted-foreground underline-offset-4 hover:underline">ログインはこちら</a>
		</form>
	</CardContent>
</Card>
