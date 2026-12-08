import { describe, expect, test } from "vitest";
import { fileRefUrl } from "./file-ref.ts";

const root = "C:\\Users\\me\\vault";

describe("fileRefUrl", () => {
	test("a Windows path becomes a file URL, spaces and # included", () => {
		expect(fileRefUrl("C:\\Users\\me\\My Notes\\a #1.md", null)).toBe("file:///C:/Users/me/My%20Notes/a%20%231.md");
	});

	test("a file URL is kept, without its line anchor", () => {
		expect(fileRefUrl("file:///C:/x/a%20b.ts#L12", null)).toBe("file:///C:/x/a%20b.ts");
	});

	test("a relative path is found inside the workspace", () => {
		expect(fileRefUrl("work/active/Note.md", root)).toBe("file:///C:/Users/me/vault/work/active/Note.md");
		expect(fileRefUrl("work/active/My%20Note.md", root)).toBe("file:///C:/Users/me/vault/work/active/My%20Note.md");
	});

	test("a line number is dropped", () => {
		expect(fileRefUrl("src/main/index.ts:123", root)).toBe("file:///C:/Users/me/vault/src/main/index.ts");
	});

	test("web links, anchors, network paths and a relative path with no workspace are not files", () => {
		for (const text of ["https://a.com/x.png", "mailto:a@b.c", "#top", "\\\\host\\share\\a.txt", "//host/a.txt", "file://host/a.txt", "/wrapped"]) {
			expect(fileRefUrl(text, root)).toBeNull();
		}
		expect(fileRefUrl("work/Note.md", null)).toBeNull();
	});

	test("inline code counts only when it reads as a path", () => {
		const code = { code: true };
		expect(fileRefUrl("src/main/index.ts", root, code)).toBe("file:///C:/Users/me/vault/src/main/index.ts");
		expect(fileRefUrl("Downloads\\kit\\", root, code)).toBe("file:///C:/Users/me/vault/Downloads/kit/");
		expect(fileRefUrl("C:\\Windows", null, code)).toBe("file:///C:/Windows");
		for (const text of ["npm i -g @openai/codex", "example.com/wrapped", "index.ts", 'git add -- "a/b.md"', "a\nb/c.md"]) {
			expect(fileRefUrl(text, root, code)).toBeNull();
		}
	});
});
