<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent } from '#lib/components/ui/card/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { page } from '$app/state';
	import { reauthenticate, reauthErrorMessage } from '#lib/app/passkey.js';
	import ReauthPrompt from '#lib/components/ReauthPrompt.svelte';

	let { data, form } = $props();

	let householdId = $state('');
	let name = $state('');
	let busy = $state(false);
	let reauthError = $state('');
	let reauthed = $state(false);
	const needsReauth = $derived(!reauthed && (data.needsReauth || form?.reauth === true));

	$effect(() => {
		if (!householdId && data.households?.length) householdId = data.households[0].id;
	});

	async function confirmIdentity(password?: string) {
		reauthError = '';
		busy = true;
		try {
			await reauthenticate(password);
			reauthed = true;
		} catch (err) {
			reauthError = reauthErrorMessage(err) ?? reauthError;
		} finally {
			busy = false;
		}
	}

	// 名前付きアクションは元の認可リクエストのクエリを残したまま送る。
	const action = (name: 'allow' | 'deny') => `${page.url.search}&/${name}`;
</script>

<Card class="mx-auto my-8 max-w-md">
	<CardContent class="flex flex-col gap-3">
		{#if data.error}
			<h1 class="text-lg font-semibold">接続できません</h1>
			<p class="text-destructive">{data.error}</p>
		{:else if data.client}
			<h1 class="text-lg font-semibold">エージェント接続の許可</h1>
			<div class="flex flex-col gap-1">
				<p class="text-xl"><b>{data.client.host}</b></p>
				{#if data.client.kind === 'dcr'}<p class="text-xs text-muted-foreground">(許可後の戻り先のドメイン。このクライアントは自己登録のため、ドメインで身元を確かめられません)</p>{/if}
				{#if data.client.name}<p class="text-muted-foreground">「{data.client.name}」と名乗っています</p>{/if}
			</div>
			<p class="text-sm">
				このエージェントに、選んだ世帯の在庫(品目・購入・使い切り・残量補正・定期便・商品リンク)の閲覧と変更を許可します。
				世帯の owner なら、リードタイムの既定値も変更できます。世帯のメンバーや招待、アカウントには触れられません。
			</p>
			<p class="text-sm text-amber-700 dark:text-amber-500">
				心当たりのないドメイン({data.client.host})なら許可しないでください。{#if data.client.kind === 'cimd'}許可後の戻り先は {data.client.redirectHost} です。{/if}
			</p>

			{#if data.households.length === 0}
				<p class="text-destructive">所属している世帯がありません。</p>
			{:else}
				{#if needsReauth}
					<ReauthPrompt
						hasPassword={data.hasPassword}
						hasPasskey={data.hasPasskey}
						{busy}
						message="エージェント接続を作るため、本人確認をしてください。"
						onconfirm={confirmIdentity}
					/>
					{#if reauthError}<p class="text-sm text-destructive">{reauthError}</p>{/if}
				{/if}
				<form method="POST" action={action('allow')} class="flex flex-col gap-3">
					<label class="grid gap-1.5 text-sm font-medium">
						操作させる世帯
						<NativeSelect name="householdId" bind:value={householdId} class="w-full">
							{#each data.households as h (h.id)}<NativeSelectOption value={h.id}>{h.name}</NativeSelectOption>{/each}
						</NativeSelect>
					</label>
					<label class="grid gap-1.5 text-sm font-medium">
						接続の名前(一覧での表示用)
						<Input name="name" bind:value={name} maxlength={50} placeholder={data.client.name ?? data.client.host} />
					</label>
					<Button type="submit" size="lg" disabled={needsReauth}>許可する</Button>
				</form>
			{/if}
			<form method="POST" action={action('deny')} class="text-center">
				<Button type="submit" variant="link" class="text-muted-foreground">許可しない</Button>
			</form>
			{#if form?.error}<p class="text-sm text-destructive">{form.error}</p>{/if}
		{/if}
	</CardContent>
</Card>
