<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Card, CardContent, CardDescription, CardHeader } from '#lib/components/ui/card/index.js';
	import { resolve } from '$app/paths';
	let { data, form } = $props();

	const unusable: Record<string, string> = {
		used: 'この招待コードは既に使われています。',
		expired: 'この招待コードは有効期限が切れています。',
		revoked: 'この招待コードは無効化されています。'
	};
</script>

<svelte:head><title>世帯への招待 — Stockify</title></svelte:head>

<Card class="mx-auto my-8 max-w-md">
	<CardHeader>
		<h1 class="text-xl font-semibold">世帯「{data.invite.householdName}」への招待</h1>
		{#if data.invite.issuer}
			<CardDescription>{data.invite.issuer} さんからの招待です。</CardDescription>
		{/if}
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if data.invite.alreadyMember}
			<p>この世帯には既に参加しています。</p>
			<form method="POST" class="flex flex-col">
				<Button type="submit" size="lg">この世帯を開く</Button>
			</form>
		{:else if data.invite.state !== 'active'}
			<p class="text-destructive">{unusable[data.invite.state]}招待した人に再発行を依頼してください。</p>
		{:else if data.loggedIn}
			<!-- 参加後は世帯のデータを読み直すため、enhance を使わずページごと遷移する。 -->
			<form method="POST" class="flex flex-col">
				<Button type="submit" size="lg">参加する</Button>
			</form>
		{:else}
			<p class="text-sm">参加するには、ログインするかアカウントを登録してください。</p>
			<!-- クエリ付きの移動先なので GET フォームで送る(ログイン後は確認画面へ戻る)。 -->
			<form method="GET" action={resolve('/register')} class="flex flex-col">
				<input type="hidden" name="invite" value={data.code} />
				<Button type="submit" size="lg">アカウントを登録して参加</Button>
			</form>
			<form method="GET" action={resolve('/login')} class="flex flex-col">
				<input type="hidden" name="next" value={`/invite/${data.code}`} />
				<Button type="submit" variant="outline" size="lg">ログインして参加</Button>
			</form>
		{/if}

		{#if form?.error}<p class="text-sm text-destructive">{form.error}</p>{/if}
	</CardContent>
</Card>
