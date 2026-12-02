<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '#lib/components/ui/dialog/index.js';
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { store } from '#lib/app/store.svelte.js';
	import { IndexedDbRepository } from '#lib/repo/indexeddb.js';
	import { formatDate } from '#lib/format.js';
	import { buildInviteRequestBody } from '#lib/app/inviteRequest.js';
	import InviteLinkShare from '#lib/components/InviteLinkShare.svelte';
	import PasswordChangeForm from '#lib/components/PasswordChangeForm.svelte';
	import CredentialsSection from '#lib/components/CredentialsSection.svelte';
	import AgentConnectionsSection from '#lib/components/AgentConnectionsSection.svelte';
	import { api, isPasskeyCancel, withPasskeyReauth } from '#lib/app/passkey.js';

	let { data } = $props();
	/** パスワードのない会員(パスキーのみ)は、削除の確認をパスワードの代わりにパスキーの本人確認で行う。 */
	const hasPassword = $derived(data.credentials.hasPassword);

	let inviteCode = $state('');
	let joinError = $state('');
	let inviteExpiry = $state('');
	let lastCode = $state<string | null>(null);
	let copiedCode = $state<string | null>(null);
	let busy = $state(false);
	type AdminUser = { id: string; username: string; resetLinkExpiresAt: number | null };
	type HouseholdSummary = { id: string; name: string; memberCount: number; ownerCount: number; itemCount: number; createdAt: number; activeInviteCount: number };
	type HouseholdMember = { userId: string; username: string; role: 'owner' | 'manager' | 'member' };
	let adminUsers = $state<AdminUser[]>([]);
	let householdMembers = $derived(data.members ?? []);
	let resetResult = $state<{ username: string; password: string } | null>(null);
	/** 発行直後のリセットリンク。URL はこのときしか見られない(ADR 0011)。 */
	let issuedLink = $state<{ username: string; url: string } | null>(null);
	let adminError = $state('');
	let deleteUsername = $state('');
	let deletePassword = $state('');
	let deleteError = $state('');
	let showDeleteAccount = $state(false);
	let memberError = $state('');
	let adminHouseholds = $state<HouseholdSummary[]>([]);
	let adminHouseholdName = $state('');
	let adminHouseholdError = $state('');
	let adminInviteCodes = $state<Record<string, string>>({});
	/** 一覧でリンク・QR を開いている招待。 */
	let openLinkId = $state<string | null>(null);

	async function copyToClipboard(code: string) {
		try {
			await navigator.clipboard.writeText(code);
			copiedCode = code;
			setTimeout(() => {
				if (copiedCode === code) copiedCode = null;
			}, 2000);
		} catch {
			// クリップボードが使えない環境でも、画面上のコードは利用できる。
		}
	}

	// ゲスト(IndexedDB)に残っているローカルデータの件数(取り込み導線用)。
	let guestItemCount = $state(0);
	let importMsg = $state('');

	onMount(async () => {
		try {
			const guest = new IndexedDbRepository();
			const snap = await guest.exportAll();
			guestItemCount = snap.items.length;
		} catch {
			guestItemCount = 0;
		}
		if (data.user?.instanceRole === 'super_admin') {
			await loadAdminUsers();
			adminHouseholds = data.adminHouseholds ?? [];
		}
	});

	async function joinHousehold(e: SubmitEvent) {
		e.preventDefault();
		joinError = '';
		const res = await fetch('/api/households/join', {
			method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: inviteCode })
		});
		if (!res.ok) { joinError = (await res.json().catch(() => ({}))).message ?? '世帯への参加に失敗しました。'; return; }
		inviteCode = '';
		await refreshAll();
	}

	async function loadAdminUsers() {
		const res = await fetch('/api/admin/users');
		if (res.ok) adminUsers = await res.json();
	}

	const formatExpiry = (ms: number) =>
		new Date(ms).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

	async function issueResetLink(user: AdminUser) {
		const message = user.resetLinkExpiresAt
			? `${user.username} のリセットリンクを再発行しますか?未使用の古いリンクは使えなくなります。`
			: `${user.username} のリセットリンクを発行しますか?本人がリンクを使うと、パスワードとパスキーがすべて置き換わります。`;
		if (!confirm(message)) return;
		adminError = '';
		resetResult = null;
		try {
			const result = await api<{ url: string }>(`/api/admin/users/${user.id}/reset-link`, { method: 'POST' });
			issuedLink = { username: user.username, url: result.url };
		} catch (err) {
			adminError = err instanceof Error ? err.message : 'リセットリンクの発行に失敗しました。';
		}
		await loadAdminUsers();
	}

	async function revokeResetLink(user: AdminUser) {
		if (!confirm(`${user.username} のリセットリンクを取り消しますか?`)) return;
		adminError = '';
		try {
			await api(`/api/admin/users/${user.id}/reset-link`, { method: 'DELETE' });
			if (issuedLink?.username === user.username) issuedLink = null;
		} catch (err) {
			adminError = err instanceof Error ? err.message : 'リセットリンクの取り消しに失敗しました。';
		}
		await loadAdminUsers();
	}

	async function resetUser(user: AdminUser) {
		adminError = '';
		resetResult = null;
		busy = true;
		try {
			const res = await fetch(`/api/admin/users/${user.id}/reset`, { method: 'POST' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				adminError = result.message ?? 'パスワードのリセットに失敗しました。';
				return;
			}
			resetResult = { username: user.username, password: result.temporaryPassword };
			// 未使用のリセットリンクは使えなくなっている。
			if (issuedLink?.username === user.username) issuedLink = null;
			await loadAdminUsers();
		} finally {
			busy = false;
		}
	}

	async function deleteAdminUser(user: AdminUser) {
		const username = window.prompt(`削除するユーザー名「${user.username}」を入力してください。`);
		if (username === null) return;
		const password = hasPassword ? window.prompt('操作するsuper_adminの現在のパスワードを入力してください。') : '';
		if (password === null) return;
		adminError = '';
		try {
			const body = JSON.stringify({ username, password });
			await withPasskeyReauth(() => api(`/api/admin/users/${user.id}`, { method: 'DELETE', body }));
		} catch (err) {
			if (!isPasskeyCancel(err)) adminError = err instanceof Error ? err.message : 'ユーザーの削除に失敗しました。';
			return;
		}
		adminUsers = adminUsers.filter((candidate) => candidate.id !== user.id);
	}

	async function deleteAccount(e: SubmitEvent) {
		e.preventDefault();
		deleteError = '';
		try {
			const body = JSON.stringify({ username: deleteUsername, password: hasPassword ? deletePassword : '' });
			await withPasskeyReauth(() => api('/api/account/delete', { method: 'DELETE', body }));
		} catch (err) {
			if (!isPasskeyCancel(err)) deleteError = err instanceof Error ? err.message : 'アカウントの削除に失敗しました。';
			return;
		}
		window.location.href = '/login?deleted=1';
	}

	async function promoteMember(member: HouseholdMember) {
		memberError = '';
		busy = true;
		try {
			const res = await fetch(`/api/households/members/${member.userId}/promote`, { method: 'POST' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
			memberError = result.message ?? 'managerの任命に失敗しました。';
				return;
			}
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function demoteManager(member: HouseholdMember) {
		memberError = '';
		busy = true;
		try {
			const res = await fetch(`/api/households/members/${member.userId}/demote`, { method: 'POST' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				memberError = result.message ?? 'managerの解任に失敗しました。';
				return;
			}
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function removeMember(member: HouseholdMember) {
		memberError = '';
		busy = true;
		try {
			const res = await fetch(`/api/households/members/${member.userId}/remove`, { method: 'DELETE' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				memberError = result.message ?? 'メンバーの除名に失敗しました。';
				return;
			}
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function requestTransfer(member: HouseholdMember) {
		const res = await fetch('/api/households/transfers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ candidateUserId: member.userId }) });
		if (!res.ok) memberError = (await res.json().catch(() => ({}))).message ?? 'owner交代の申請に失敗しました。';
		else memberError = `${member.username}さんへowner交代の申請を送りました。`;
	}

	async function createInvite(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		try {
			const res = await fetch('/api/invites', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(buildInviteRequestBody(inviteExpiry))
			});
			const json = await res.json();
			lastCode = json.code ?? null;
			if (lastCode) await copyToClipboard(lastCode);
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function revoke(id: string) {
		await fetch(`/api/invites/${id}/revoke`, { method: 'POST' });
		await refreshAll();
	}
	async function remove(id: string) {
		await fetch(`/api/invites/${id}`, { method: 'DELETE' });
		await refreshAll();
	}

	async function acceptTransfer(id: string, accept: boolean) {
		await fetch(`/api/households/transfers/${id}/${accept ? 'accept' : 'reject'}`, { method: 'POST' });
		await refreshAll();
	}

	async function createAdminHousehold(e: SubmitEvent) {
		e.preventDefault();
		adminHouseholdError = '';
		const res = await fetch('/api/admin/households', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: adminHouseholdName }) });
		if (!res.ok) { adminHouseholdError = (await res.json().catch(() => ({}))).message ?? '世帯の作成に失敗しました。'; return; }
		adminHouseholdName = '';
		const list = await fetch('/api/admin/households');
		if (list.ok) adminHouseholds = await list.json();
	}

	async function deleteAdminHousehold(household: HouseholdSummary) {
		const expectedName = window.prompt(`削除する世帯名「${household.name}」を入力してください。`);
		if (expectedName === null) return;
		const res = await fetch(`/api/admin/households/${household.id}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedName }) });
		if (!res.ok) { adminHouseholdError = (await res.json().catch(() => ({}))).message ?? '世帯の削除に失敗しました。'; return; }
		adminHouseholds = adminHouseholds.filter((h) => h.id !== household.id);
	}

	async function createAdminInvite(household: HouseholdSummary) {
		const res = await fetch(`/api/admin/households/${household.id}/invites`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
		const result = await res.json().catch(() => ({}));
		if (!res.ok) { adminHouseholdError = result.message ?? '招待コードの発行に失敗しました。'; return; }
		adminInviteCodes = { ...adminInviteCodes, [household.id]: result.code };
		if (result.code) await copyToClipboard(result.code);
	}

	async function importGuest() {
		busy = true;
		importMsg = '';
		try {
			const guest = new IndexedDbRepository();
			const snap = await guest.exportAll();
			const res = await fetch('/api/import', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(snap)
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.message ?? 'ゲストデータの取り込みに失敗しました。');
			await guest.clearAll();
			importMsg = `${json.items} 件の品目を取り込みました。`;
			guestItemCount = 0;
			await store.load();
		} finally {
			busy = false;
		}
	}

	const stateLabel: Record<string, string> = {
		active: '有効',
		used: '使用済み',
		expired: '期限切れ',
		revoked: '無効化'
	};

</script>

<h1 class="mb-4 text-2xl font-semibold">アカウント</h1>

<Card class="mb-4">
	<CardContent class="flex items-center gap-2">
		<div>ユーザー名: <b>{store.user?.username ?? '—'}</b></div>
		{#if store.user?.instanceRole === 'super_admin'}
			<Badge variant="secondary">インスタンス管理者</Badge>
		{/if}
	</CardContent>
</Card>

<CredentialsSection credentials={data.credentials} />

<PasswordChangeForm {hasPassword} />

<AgentConnectionsSection connections={data.agentConnections} households={store.households} mcpUrl={data.mcpUrl} credentials={data.credentials} />

<Card class="mb-4">
	<CardHeader><CardTitle>所属している世帯</CardTitle></CardHeader>
	<CardContent class="flex flex-col gap-3">
		<ul class="flex flex-col gap-1">
			{#each store.households as h (h.id)}
				<li class="flex items-center gap-2 text-sm">
					<span>{h.name}</span>
					<span class="text-muted-foreground">({h.role === 'owner' ? 'owner' : h.role === 'manager' ? 'manager' : 'メンバー'})</span>
					{#if store.activeHousehold?.id === h.id}
						<Badge variant="secondary">選択中</Badge>
					{/if}
				</li>
			{/each}
		</ul>
		<form onsubmit={joinHousehold} class="flex gap-2">
			<Input bind:value={inviteCode} placeholder="招待コードで別の世帯に参加" class="flex-1" />
			<Button type="submit" disabled={busy}>世帯に参加</Button>
		</form>
		{#if joinError}<p class="text-sm text-destructive">{joinError}</p>{/if}
	</CardContent>
</Card>

{#if guestItemCount > 0 && store.activeHousehold}
	<Card class="mb-4">
		<CardHeader>
			<CardTitle>ゲストデータの取り込み</CardTitle>
			<CardDescription>
				この端末のゲスト(ローカル)に {guestItemCount} 件の品目があります。現在の世帯「{store
					.activeHousehold.name}」へ取り込めます。
			</CardDescription>
		</CardHeader>
		<CardContent class="flex items-center gap-3">
			<Button onclick={importGuest} disabled={busy}>取り込む</Button>
			{#if importMsg}<span class="text-sm text-green-600">{importMsg}</span>{/if}
		</CardContent>
	</Card>
{/if}

{#if data.canManageInvites}
	<Card class="mb-4">
		<CardHeader><CardTitle>招待(世帯「{store.activeHousehold?.name}」へ招く)</CardTitle></CardHeader>
		<CardContent class="flex flex-col gap-3">
			<form onsubmit={createInvite} class="flex items-center gap-2">
				<Input bind:value={inviteExpiry} type="number" min="1" placeholder="有効日数(空欄=無期限)" class="flex-1" />
				<Button type="submit" disabled={busy}>招待コードを発行</Button>
			</form>
			{#if lastCode}
				<div class="flex flex-col gap-2 text-sm">
					<span class="flex flex-wrap items-center gap-2">
						発行しました: <code class="font-mono font-bold select-all">{lastCode}</code>
						<Button type="button" variant="outline" size="sm" onclick={() => copyToClipboard(lastCode!)}>{copiedCode === lastCode ? 'コピーしました' : 'コードをコピー'}</Button>
					</span>
					<InviteLinkShare code={lastCode} />
				</div>
			{/if}
			{#if data.invites.length > 0}
				<ul class="flex flex-col divide-y">
					{#each data.invites as inv (inv.id)}
						<li class="flex flex-wrap items-center gap-2 py-1 text-sm">
							<code class="font-mono">{inv.code}</code>
							<span class="text-muted-foreground">{stateLabel[inv.state]}</span>
							{#if inv.invitee}<span class="text-muted-foreground">→ {inv.invitee}</span>{/if}
							{#if inv.expiresAt}<span class="text-muted-foreground">〜{formatDate(inv.expiresAt)}</span>{/if}
							{#if inv.state === 'active'}
								<Button variant="link" size="sm" onclick={() => (openLinkId = openLinkId === inv.id ? null : inv.id)}>リンク</Button>
							{/if}
							<span class="ml-auto flex gap-1">
								{#if inv.state === 'active'}
									<Button variant="ghost" size="sm" class="text-amber-700 dark:text-amber-500" onclick={() => revoke(inv.id)}>無効化</Button>
								{/if}
								<Button variant="ghost" size="sm" class="text-destructive" onclick={() => remove(inv.id)}>削除</Button>
							</span>
						</li>
						{#if openLinkId === inv.id && inv.state === 'active'}
							<li class="py-2"><InviteLinkShare code={inv.code} /></li>
						{/if}
					{/each}
				</ul>
			{/if}
		</CardContent>
	</Card>
{/if}

{#if data.canManageMembers}
	<Card class="mb-4">
		<CardHeader><CardTitle>世帯メンバー</CardTitle></CardHeader>
		<CardContent class="flex flex-col gap-3">
			<ul class="flex flex-col divide-y">
				{#each householdMembers as member (member.userId)}
					<li class="flex flex-wrap items-center gap-2 py-2">
						<span>{member.username}</span>
						<span class="text-muted-foreground">({member.role === 'owner' ? 'owner' : member.role === 'manager' ? 'manager' : 'メンバー'})</span>
						<span class="ml-auto flex flex-wrap gap-2">
							{#if member.role === 'member'}
								<Button variant="outline" size="sm" onclick={() => promoteMember(member)} disabled={busy}>managerに任命</Button>
							{/if}
							{#if member.role === 'manager'}
								<Button variant="outline" size="sm" onclick={() => demoteManager(member)} disabled={busy}>managerを解任</Button>
							{/if}
							{#if member.role !== 'owner'}
								<Button variant="destructive" size="sm" onclick={() => removeMember(member)} disabled={busy}>除名</Button>
								<Button variant="outline" size="sm" onclick={() => requestTransfer(member)} disabled={busy}>owner候補に指名</Button>
							{/if}
						</span>
					</li>
				{/each}
			</ul>
			{#if memberError}<p class="text-sm text-destructive">{memberError}</p>{/if}
		</CardContent>
	</Card>
{/if}

{#if data.pendingTransfers.length > 0}
	<Card class="mb-4">
		<CardHeader><CardTitle>owner交代の申請</CardTitle></CardHeader>
		<CardContent class="flex flex-col gap-2">
			{#each data.pendingTransfers as transfer (transfer.id)}
				<div class="flex flex-wrap items-center gap-2">
					<span>世帯「{transfer.householdName}」のownerになる申請です。</span>
					<Button size="sm" onclick={() => acceptTransfer(transfer.id, true)} disabled={busy}>承認</Button>
					<Button variant="outline" size="sm" onclick={() => acceptTransfer(transfer.id, false)} disabled={busy}>拒否</Button>
				</div>
			{/each}
		</CardContent>
	</Card>
{/if}

{#if data.user?.instanceRole === 'super_admin'}
	<Card class="mb-4">
		<CardHeader><CardTitle>世帯管理</CardTitle></CardHeader>
		<CardContent class="flex flex-col gap-3">
			<form onsubmit={createAdminHousehold} class="flex gap-2">
				<Input bind:value={adminHouseholdName} placeholder="世帯名" class="flex-1" />
				<Button type="submit" disabled={busy}>世帯を作成</Button>
			</form>
			<div class="flex flex-col divide-y border-t">
				{#each adminHouseholds as household (household.id)}
					<div class="flex flex-wrap items-center gap-2 py-2 text-sm">
						<span>{household.name}</span><span class="text-muted-foreground">所属{household.memberCount}人 / owner{household.ownerCount}人 / 品目{household.itemCount}件 / 招待{household.activeInviteCount}件</span>
						<Button size="sm" onclick={() => createAdminInvite(household)}>招待コード発行</Button>
						{#if adminInviteCodes[household.id]}
							<code class="font-mono select-all">{adminInviteCodes[household.id]}</code>
							<Button type="button" variant="outline" size="sm" onclick={() => copyToClipboard(adminInviteCodes[household.id])}>{copiedCode === adminInviteCodes[household.id] ? 'コピーしました' : 'コピー'}</Button>
							<InviteLinkShare code={adminInviteCodes[household.id]} />
						{/if}
						<Button variant="destructive" size="sm" class="ml-auto" onclick={() => deleteAdminHousehold(household)}>削除</Button>
					</div>
				{/each}
			</div>
			{#if adminHouseholdError}<p class="text-sm text-destructive">{adminHouseholdError}</p>{/if}
		</CardContent>
	</Card>
	<Card class="mb-4">
		<CardHeader>
			<CardTitle>ユーザーパスワードのリセット</CardTitle>
			<CardDescription>一時パスワードを発行すると、対象ユーザーの登録済みパスキーはすべて削除され、全セッションが無効になり、次回ログイン時に変更が必要になります。リセットリンク(24時間有効・1回限り)は、本人が使った時点で同じ初期化を行い、本人が新しいパスワードかパスキーを設定します。発行しただけでは本人のログインは変わりません。</CardDescription>
		</CardHeader>
		<CardContent class="flex flex-col gap-3">
			{#if adminUsers.length === 0}
				<p class="text-muted-foreground">自分以外のユーザーはいません。</p>
			{:else}
				<ul class="flex flex-col divide-y">
					{#each adminUsers as user (user.id)}
						<li class="flex flex-wrap items-center gap-2 py-2">
							<span>{user.username}</span>
							{#if user.resetLinkExpiresAt}
								<small class="text-muted-foreground">リンク発行中(〜{formatExpiry(user.resetLinkExpiresAt)})</small>
								<Button variant="link" size="sm" class="h-auto p-0 text-muted-foreground" onclick={() => revokeResetLink(user)} disabled={busy}>取り消し</Button>
							{/if}
							<span class="ml-auto flex flex-wrap gap-2">
								<Button variant="outline" size="sm" onclick={() => resetUser(user)} disabled={busy}>一時パスワードを発行</Button>
								<Button variant="outline" size="sm" onclick={() => issueResetLink(user)} disabled={busy}>{user.resetLinkExpiresAt ? 'リンクを再発行' : 'リセットリンクを発行'}</Button>
								<Button variant="destructive" size="sm" onclick={() => deleteAdminUser(user)} disabled={busy}>削除</Button>
							</span>
						</li>
					{/each}
				</ul>
			{/if}
			{#if adminError}<p class="text-sm text-destructive">{adminError}</p>{/if}
			{#if resetResult}
				<p class="text-sm text-amber-700 dark:text-amber-500">ユーザー <b>{resetResult.username}</b> のパスキーを削除し、一時パスワードを発行しました（この画面でのみ表示）:</p>
				<code class="block rounded-md bg-muted p-2 font-mono select-all">{resetResult.password}</code>
			{/if}
			{#if issuedLink}
				<p class="text-sm text-amber-700 dark:text-amber-500">ユーザー <b>{issuedLink.username}</b> のリセットリンクです(24時間有効・1回限り。この画面でのみ表示)。本人に渡してください:</p>
				<div class="flex items-center gap-2">
					<code class="min-w-0 flex-1 rounded-md bg-muted p-2 font-mono text-xs break-all select-all">{issuedLink.url}</code>
					<Button type="button" variant="outline" size="sm" onclick={() => copyToClipboard(issuedLink!.url)}>{copiedCode === issuedLink.url ? 'コピーしました' : 'コピー'}</Button>
				</div>
			{/if}
		</CardContent>
	</Card>
{/if}

<Card class="mt-8 mb-4">
	<CardContent>
		<Button type="button" variant="destructive" onclick={() => { showDeleteAccount = true; deleteError = ''; }}>アカウントを削除</Button>
	</CardContent>
</Card>

<Dialog bind:open={showDeleteAccount}>
	<DialogContent class="sm:max-w-md">
		<DialogHeader>
			<DialogTitle>アカウントの削除</DialogTitle>
			<DialogDescription>この操作は取り消せません。ownerになっている世帯がある場合は、先にownerを委任してください。</DialogDescription>
		</DialogHeader>
		<form onsubmit={deleteAccount} class="flex flex-col gap-3">
			<Input bind:value={deleteUsername} placeholder="ユーザー名" autocomplete="username" required />
			{#if hasPassword}
				<Input bind:value={deletePassword} type="password" placeholder="現在のパスワード" autocomplete="current-password" required />
			{:else}
				<small class="text-muted-foreground">削除の前に、必要に応じてパスキーで本人確認します。</small>
			{/if}
			<div class="flex justify-end gap-2">
				<Button type="button" variant="outline" onclick={() => { showDeleteAccount = false; deleteError = ''; }}>キャンセル</Button>
				<Button type="submit" variant="destructive" disabled={busy}>削除する</Button>
			</div>
		</form>
		{#if deleteError}<p class="text-sm text-destructive">{deleteError}</p>{/if}
	</DialogContent>
</Dialog>
