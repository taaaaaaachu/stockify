import { describe, expect, it } from 'vitest';
import { statusBg, statusLabel } from './stockStatus.js';

describe('stockStatus', () => {
	it('どの状態にも表示名と色がある', () => {
		const statuses = ['unknown', 'ok', 'restock', 'depleted', 'low'] as const;
		for (const s of statuses) {
			expect(statusLabel[s]).toBeTruthy();
			expect(statusBg[s]).toMatch(/^bg-/);
		}
	});

	it('注意を促す状態は「十分」と色を分ける', () => {
		expect(statusBg.depleted).not.toBe(statusBg.ok);
		expect(statusBg.restock).not.toBe(statusBg.ok);
		expect(statusBg.low).not.toBe(statusBg.ok);
	});
});
