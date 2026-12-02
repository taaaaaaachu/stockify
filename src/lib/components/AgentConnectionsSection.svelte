<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { refreshAll } from '$app/navigation';
	import { formatDate } from '#lib/format.js';
	import { ApiError, REAUTH_REQUIRED, api, reauthenticate, reauthErrorMessage } from '#lib/app/passkey.js';
	import ReauthPrompt from './ReauthPrompt.svelte';

	interface Connection {
		id: string;
		name: string;
		householdName: string;
		origin: string;
		createdAt: number;
		lastUsedAt: number;
	}
	let {
		connections,
		households,
		mcpUrl,
		credentials
	}: {
		connections: Connection[];
		households: { id: string; name: string }[];
		mcpUrl: string;
		credentials: { hasPassword: boolean; passkeys: unknown[] };
	} = $props();

	let name = $state('');
	let householdId = $state('');
	let busy = $state(false);
	let errorMessage = $state('');
	let needsReauth = $state(false);
	/** 発行直後に一度だけ見せるトークン。 */
	let issued = $state<{ name: string; token: string } | null>(null);

	$effect(() => {
		if (!householdId && households.length > 0) householdId = households[0].id;
	});

	async function issue() {
		errorMessage = '';
		busy = true;
		try {
			const r = await api<{ token: string }>('/api/agent-connections', { method: 'POST', body: JSON.stringify({ name, householdId }) });
			issued = { name, token: r.token };
			name = '';
			await refreshAll();
		} catch (err) {
			if (err instanceof ApiError && err.status === REAUTH_REQUIRED) needsReauth = true;
			else errorMessage = err instanceof Error ? err.message : '発行に失敗しました。';
		} finally {
			busy = false;
		}
	}

	async function confirmIdentity(password?: string) {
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
		needsReauth = false;
		await issue();
	}

	async function revoke(c: Connection) {
		if (!window.confirm(`エージェント接続「${c.name}」(${c.householdName})を取り消しますか?`)) return;
		errorMessage = '';
		try {
			await api(`/api/agent-connections/${c.id}`, { method: 'DELETE' });
			await refreshAll();
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : '取り消しに失敗しました。';
		}
	}

</script>

<Card class="mb-4">
	<CardHeader>
		<CardTitle>エージェント接続</CardTitle>
		<CardDescription>
			AI エージェントに、選んだ世帯の在庫を操作させます。MCP の URL は <code class="rounded bg-muted px-1 font-mono text-xs break-all">{mcpUrl}</code> です。OAuth に対応したエージェントはこの URL だけで繋がります。対応していないエージェントには、ここでトークンを発行して渡してください。90日使われない接続は自動で消えます。
		</CardDescription>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if connections.length > 0}
			<ul class="flex flex-col divide-y">
				{#each connections as c (c.id)}
					<li class="flex flex-wrap items-center gap-2 py-2">
						<span class="flex flex-col">
							<span>{c.name} <span class="text-sm text-muted-foreground">→ {c.householdName}</span></span>
							<span class="text-xs text-muted-foreground">{c.origin} ・ 作成 {formatDate(c.createdAt)} ・ 最終使用 {formatDate(c.lastUsedAt)}</span>
						</span>
						<Button type="button" variant="destructive" size="sm" onclick={() => revoke(c)} class="ml-auto">取り消す</Button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-muted-foreground">まだありません。</p>
		{/if}

		{#if issued}
			<div class="flex flex-col gap-2 rounded-lg border border-green-600/50 p-3">
				<b class="text-sm">「{issued.name}」のトークン</b>
				<span class="text-sm text-muted-foreground">この画面を離れると二度と表示できません。エージェントの設定で <code class="font-mono">Authorization: Bearer &lt;トークン&gt;</code> として使います。</span>
				<Input readonly value={issued.token} onfocus={(e) => e.currentTarget.select()} class="font-mono" />
				<Button type="button" variant="link" onclick={() => (issued = null)} class="h-auto self-start p-0 text-muted-foreground">閉じる</Button>
			</div>
		{/if}

		{#if needsReauth}
			<ReauthPrompt
				hasPassword={credentials.hasPassword}
				hasPasskey={credentials.passkeys.length > 0}
				{busy}
				message="エージェント接続を作るため、本人確認をしてください。"
				onconfirm={confirmIdentity}
				oncancel={() => (needsReauth = false)}
			/>
		{/if}

		{#if households.length > 0}
			<form onsubmit={(e) => (e.preventDefault(), issue())} class="flex flex-wrap gap-2">
				<Input bind:value={name} placeholder="名前(例: muse)" maxlength={50} required class="min-w-32 flex-1" />
				<NativeSelect bind:value={householdId} aria-label="世帯">
					{#each households as h (h.id)}<NativeSelectOption value={h.id}>{h.name}</NativeSelectOption>{/each}
				</NativeSelect>
				<Button type="submit" disabled={busy}>トークンを発行</Button>
			</form>
		{/if}

		{#if errorMessage}<p class="text-sm text-destructive">{errorMessage}</p>{/if}
	</CardContent>
</Card>
