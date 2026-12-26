import { expect, test } from "vitest";
import { dockedGrid, fullTabs, tabPlace, type PanelHome } from "./docked-grid.ts";
import { gridPanelCount } from "./grid-save.ts";

const leaf = (id: string, views: string[], extra: object = {}) => ({ type: "leaf", data: { id, views, activeView: views[0] }, size: 100, ...extra });
const grid = (leaves: object[], more: object = {}) => ({ grid: { root: { type: "branch", data: leaves }, width: 1 }, panels: { chat: { id: "chat" } }, activeGroup: "1", ...more });
const title = (panel: string): string => panel.toUpperCase();
const homes = (entries: Record<string, PanelHome>): Map<string, PanelHome> => new Map(Object.entries(entries));

test("with nothing in a window the grid is saved as it is", () => {
	const now = grid([leaf("1", ["chat"])]);
	expect(dockedGrid(now, new Map(), title)).toBe(now);
});

test("a group hidden while its panel is in a window is saved showing", () => {
	const saved = dockedGrid(grid([leaf("1", ["chat"], { visible: false }), { type: "branch", visible: false, data: [leaf("2", ["git"], { visible: false })] }]), homes({ chat: { hidden: true, group: "1", before: [] }, git: { hidden: true, group: "2", before: [] } }), title);
	expect(JSON.stringify(saved)).not.toContain("visible");
	expect(gridPanelCount(saved)).toBe(2);
});

test("a tab that went to a window is saved back among its neighbours", () => {
	const saved = dockedGrid(grid([leaf("1", ["editor", "canvas"])]), homes({ brain: { hidden: false, group: "1", before: ["editor"] } }), title) as ReturnType<typeof grid> & { grid: { root: { data: { data: { views: string[] } }[] } } };
	expect(saved.grid.root.data[0]?.data.views).toEqual(["editor", "brain", "canvas"]);
	expect(saved.panels).toEqual({ chat: { id: "chat" }, brain: { id: "brain", contentComponent: "brain", title: "BRAIN" } });
	expect(saved.activeGroup).toBe("1");
});

test("several from one group, and one from a floating group", () => {
	const now = grid([leaf("1", ["editor"])], { floatingGroups: [{ data: { id: "9", views: ["git"] }, position: { top: 1 } }] });
	const saved = dockedGrid(now, homes({ feed: { hidden: false, group: "1", before: ["brain", "editor"] }, brain: { hidden: false, group: "1", before: [] }, search: { hidden: false, group: "9", before: ["git"] } }), title) as typeof now & { grid: { root: { data: { data: { views: string[] } }[] } }; floatingGroups: unknown };
	expect(saved.grid.root.data[0]?.data.views).toEqual(["brain", "editor", "feed"]);
	expect(saved.floatingGroups).toEqual([{ data: { id: "9", views: ["git", "search"] }, position: { top: 1 } }]);
});

test("a panel whose group is gone is not invented a place, and nothing breaks", () => {
	const saved = dockedGrid(grid([leaf("1", ["chat"])]), homes({ brain: { hidden: false, group: "gone", before: [] } }), title) as ReturnType<typeof grid>;
	expect(saved.panels).toEqual({ chat: { id: "chat" } });
	expect(dockedGrid(null, homes({ chat: { hidden: true, group: "1", before: [] } }), title)).toBeNull();
});

test("whatever order they leave and return in, the tabs end up as they were", () => {
	const start = ["chat", "server", "terminal", "brain", "sessions"];
	const orders = (list: readonly string[]): string[][] => (list.length < 2 ? [[...list]] : list.flatMap((x) => orders(list.filter((y) => y !== x)).map((rest) => [x, ...rest])));
	const out = ["chat", "terminal", "brain"];
	for (const leaving of orders(out)) {
		for (const returning of orders(out)) {
			const away = new Map<string, PanelHome>();
			let tabs = [...start];
			for (const panel of leaving) {
				const all = fullTabs("1", tabs, away);
				expect(all).toEqual(start);
				tabs = tabs.filter((tab) => tab !== panel);
				away.set(panel, { hidden: false, group: "1", before: all.slice(0, all.indexOf(panel)) });
			}
			for (const panel of returning) {
				tabs.splice(tabPlace(tabs, away.get(panel)?.before ?? []), 0, panel);
				away.delete(panel);
				expect(fullTabs("1", tabs, away)).toEqual(start);
			}
			expect(tabs).toEqual(start);
		}
	}
});
