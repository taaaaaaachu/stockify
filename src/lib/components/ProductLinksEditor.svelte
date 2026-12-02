<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import { productLinkLabel, normalizeProductLinkInput } from '#lib/productLinks.js';
	import type { ProductLink } from '#lib/types.js';
	import { store } from '#lib/app/store.svelte.js';

	let { itemId, links }: { itemId: string; links: ProductLink[] } = $props();
	let label = $state('');
	let url = $state('');
	let error = $state('');
	let editingId = $state<string | null>(null);
	let editLabel = $state('');
	let editUrl = $state('');

	function validate(input: { label: string; url: string }): { label: string; url: string } | null {
		const normalized = normalizeProductLinkInput(input);
		if (!normalized) {
			error = '商品リンクは http/https のURLで、表示名100文字・URL2048文字以内にしてください。';
			return null;
		}
		return normalized;
	}

	async function add(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		const input = validate({ label, url });
		if (!input) return;
		try {
			await store.addProductLink({ itemId, ...input });
			label = '';
			url = '';
		} catch (e) {
			error = e instanceof Error ? e.message : '商品リンクを追加できませんでした。';
		}
	}

	function startEdit(link: ProductLink) {
		editingId = link.id;
		editLabel = link.label;
		editUrl = link.url;
		error = '';
	}

	async function saveEdit(e: SubmitEvent) {
		e.preventDefault();
		if (!editingId) return;
		error = '';
		const input = validate({ label: editLabel, url: editUrl });
		if (!input) return;
		try {
			await store.editProductLink(editingId, input);
			editingId = null;
		} catch (e) {
			error = e instanceof Error ? e.message : '商品リンクを保存できませんでした。';
		}
	}

	async function remove(id: string) {
		try {
			await store.removeProductLink(id);
		} catch (e) {
			error = e instanceof Error ? e.message : '商品リンクを削除できませんでした。';
		}
	}
</script>

<div class="mt-3 flex flex-col gap-3">
	{#if links.length > 0}
		<ol class="flex flex-col gap-2">
			{#each links as link, index (link.id)}
				<li class="rounded-lg border p-2">
					{#if editingId === link.id}
						<form onsubmit={saveEdit} class="flex flex-wrap items-end gap-2">
							<label class="grid min-w-32 flex-1 gap-1 text-xs">表示名<Input bind:value={editLabel} maxlength={100} /></label>
							<label class="grid min-w-48 flex-[2] gap-1 text-xs">URL<Input bind:value={editUrl} maxlength={2048} type="url" required /></label>
							<Button type="submit">保存</Button>
							<Button type="button" variant="outline" onclick={() => (editingId = null)}>やめる</Button>
						</form>
					{:else}
						<div class="flex flex-wrap items-center gap-2">
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
							<a href={link.url} target="_blank" rel="noopener noreferrer" class="text-sm font-medium underline underline-offset-4">{productLinkLabel(link)}</a>
							{#if index === 0}<Badge variant="secondary">既定</Badge>{/if}
							<span class="ml-auto flex gap-1">
								<Button type="button" variant="outline" size="icon-sm" onclick={() => store.moveProductLink(link.id, 'up')} disabled={index === 0} aria-label="上へ"><ArrowUp /></Button>
								<Button type="button" variant="outline" size="icon-sm" onclick={() => store.moveProductLink(link.id, 'down')} disabled={index === links.length - 1} aria-label="下へ"><ArrowDown /></Button>
								<Button type="button" variant="outline" size="sm" onclick={() => startEdit(link)}>編集</Button>
								<Button type="button" variant="destructive" size="sm" onclick={() => remove(link.id)}>削除</Button>
							</span>
						</div>
					{/if}
				</li>
			{/each}
		</ol>
	{:else}
		<p class="text-sm text-muted-foreground">商品リンクはまだありません。</p>
	{/if}

	<form onsubmit={add} class="flex flex-wrap items-end gap-2">
		<label class="grid min-w-32 flex-1 gap-1 text-xs">表示名(任意)<Input bind:value={label} maxlength={100} placeholder="Amazon" /></label>
		<label class="grid min-w-48 flex-[2] gap-1 text-xs">URL<Input bind:value={url} maxlength={2048} type="url" placeholder="https://..." required /></label>
		<Button type="submit">追加</Button>
	</form>
	{#if error}<p class="text-sm text-destructive">{error}</p>{/if}
</div>
