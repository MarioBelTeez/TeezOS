/**
 * The grid as it is saved: every panel at its place on the desk, whether or
 * not it is in its own window right now. So a saved layout never loses a
 * panel, whichever version opens it, and which windows were open is remembered
 * apart (main/popouts.ts). Pure, so it is tested without dockview.
 */

/**
 * Where a panel was taken from: its group, and the tabs that came before it
 * there, those in windows too. By name and not by number, so several come back
 * in their old order whichever returns first. `hidden`: it was alone, and its
 * group stays on the desk, hidden, with the panel still in it.
 */
export type PanelHome = { readonly hidden: boolean; readonly group: string; readonly before: readonly string[] };

/** Where a panel goes back among a group's tabs: after the last of those that came before it. */
export const tabPlace = (tabs: readonly string[], before: readonly string[]): number => tabs.findLastIndex((tab) => before.includes(tab)) + 1;

/** A group's tabs with those that are in a window put back. */
export function fullTabs(group: unknown, tabs: readonly string[], homes: ReadonlyMap<string, PanelHome>): string[] {
	const all = [...tabs];
	const away = [...homes].filter(([panel, home]) => home.group === group && !all.includes(panel)).sort(([, a], [, b]) => a.before.length - b.before.length);
	for (const [panel, home] of away) all.splice(tabPlace(all, home.before), 0, panel);
	return all;
}

type Leaf = { readonly type: "leaf"; readonly data?: { readonly id?: unknown; readonly views?: unknown; readonly activeView?: unknown } };

export function dockedGrid(grid: unknown, homes: ReadonlyMap<string, PanelHome>, title: (panel: string) => string): unknown {
	if (!grid || typeof grid !== "object" || homes.size === 0) return grid;
	const placed = new Set<string>();

	const withTabs = (data: Leaf["data"]): Leaf["data"] => {
		if (!data || !Array.isArray(data.views)) return data;
		const now = data.views as readonly string[];
		const views = fullTabs(data.id, now, homes);
		if (views.length === now.length) return data;
		for (const panel of views) if (!now.includes(panel)) placed.add(panel);
		return { ...data, views };
	};

	const visit = (node: unknown): unknown => {
		if (!node || typeof node !== "object") return node;
		// A group is only ever hidden because its panel is in a window.
		const { visible: _hidden, ...rest } = node as { readonly visible?: unknown; readonly type?: unknown; readonly data?: unknown };
		if (rest.type === "branch" && Array.isArray(rest.data)) return { ...rest, data: rest.data.map(visit) };
		if (rest.type === "leaf") return { ...rest, data: withTabs((rest as Leaf).data) };
		return rest;
	};

	const { grid: tree, floatingGroups, panels, ...others } = grid as { readonly grid?: { readonly root?: unknown }; readonly floatingGroups?: unknown; readonly panels?: Readonly<Record<string, unknown>> };
	const root = tree ? { ...tree, root: visit(tree.root) } : tree;
	const floating = Array.isArray(floatingGroups) ? floatingGroups.map((group: { readonly data?: Leaf["data"] }) => ({ ...group, data: withTabs(group.data) })) : floatingGroups;
	const added = Object.fromEntries([...placed].map((panel) => [panel, { id: panel, contentComponent: panel, title: title(panel) }]));
	return { ...others, grid: root, ...(floating === undefined ? {} : { floatingGroups: floating }), panels: { ...panels, ...added } };
}
