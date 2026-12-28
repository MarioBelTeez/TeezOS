import { describe, expect, test } from "vitest";
import { parseExecCommand, type ExecCall } from "./exec-command.ts";

const run: ExecCall = {
	kind: "run", model: "", prompt: null, promptFile: null, cwd: null, resumeId: null, resumeLast: false,
};

describe("parseExecCommand", () => {
	test.each([
		"codex exec",
		"codex e",
		"codex.exe exec",
		"codex.cmd e",
		'"C:\\Program Files\\bin\\codex.cmd" exec',
		"& 'C:\\x\\codex.exe' exec",
		'& "C:\\x\\codex.exe" exec',
		"'/opt/tool bin/codex' exec",
		"timeout 60 codex exec",
		"VAR=x codex exec",
		"npx codex exec",
		"VAR='two words' timeout 60 npx -y codex exec",
		"codex \\\n  exec",
		"codex \u0060\r\n  exec",
	])("recognizes %s at command position", (prefix) => {
		expect(parseExecCommand(prefix + ' "fix it"')).toEqual({ open: false, calls: [{ ...run, prompt: "fix it" }] });
	});

	test.each([
		"codex -m x exec", "codex exec -m x", "codex exec --model x", "codex exec -m=x",
		"codex exec --model=x", 'codex exec -c model="x"', "codex -c 'model=\"x\"' e",
		"codex --config=model=x exec", "codex --profile dev exec -s read-only -m x --json",
	])("reads the model and skips option values in %s", (prefix) => {
		expect(parseExecCommand(prefix + " 'do work'")?.calls).toEqual([{ ...run, model: "x", prompt: "do work" }]);
	});

	test("keeps quoted shell punctuation, escaped quotes and literal dollar signs", () => {
		expect(parseExecCommand('codex exec "say \\"hi\\"; (a && b) | # <x>" && codex e \'$literal\'')?.calls).toEqual([
			{ ...run, prompt: 'say "hi"; (a && b) | # <x>' }, { ...run, prompt: "$literal" },
		]);
	});

	test("keeps PowerShell's doubled apostrophes and escaped quotes", () => {
		expect(parseExecCommand("codex exec 'don''t change'; codex e \"say `\"hi`\"\"")?.calls).toEqual([
			{ ...run, prompt: "don't change" }, { ...run, prompt: 'say "hi"' },
		]);
	});

	test("treats flags following -- as literal prompt text", () => {
		expect(parseExecCommand("codex exec -- --help")?.calls).toEqual([{ ...run, prompt: "--help" }]);
	});

	test("distinguishes review options, explicit resume ids and --last", () => {
		expect(parseExecCommand("codex exec review --base main 'check it'; codex e resume abc-123 'go on' & codex exec resume --last -m x next")).toEqual({
			open: false,
			calls: [
				{ ...run, kind: "review", prompt: "check it" },
				{ ...run, kind: "resume", resumeId: "abc-123", prompt: "go on" },
				{ ...run, kind: "resume", resumeLast: true, model: "x", prompt: "next" },
			],
		});
	});

	test.each([
		"codex exec", "codex exec -", "cat input | codex exec -", "Get-Content input | codex e",
		"codex exec $prompt", 'codex exec "$env:PROMPT"', "codex exec ${prompt}", "codex exec %PROMPT%",
		'codex exec "fix $file"', "codex exec $(cat input)", 'codex exec "$(cat input)"',
		"codex exec $(echo a; codex exec fake)", "codex exec < $file",
	])("leaves unknown input unresolved for %s", (command) => {
		expect(parseExecCommand(command)).toEqual({ open: false, calls: [run] });
	});

	test("separates input files from output and diagnostic redirects", () => {
		expect(parseExecCommand('codex exec - < "task one.md" > out 2>&1 && codex exec </d/work/task.md')?.calls).toEqual([
			{ ...run, promptFile: "task one.md" }, { ...run, promptFile: "D:\\work\\task.md" },
		]);
	});

	test("tracks cd, local overrides, grouped background calls and Git Bash paths", () => {
		expect(parseExecCommand('cd /c/Users/x && (codex exec a) & (cd "D:\\work dir"; codex e b) & codex exec -C /e/src c; codex e d')).toEqual({
			open: false,
			calls: [
				{ ...run, cwd: "C:\\Users\\x", prompt: "a" }, { ...run, cwd: "D:\\work dir", prompt: "b" },
				{ ...run, cwd: "E:\\src", prompt: "c" }, { ...run, cwd: "C:\\Users\\x", prompt: "d" },
			],
		});
	});

	test.each([
		['cd "C:\\src dir"; codex exec', "C:\\src dir"],
		['codex --cd "C:\\src dir" exec', "C:\\src dir"],
		["cd /d/old && codex exec --cd=/c/src", "C:\\src"],
		["cd $dir && codex exec", null],
		["cd /d/old && codex exec -C $dir", null],
	])("resolves only literal working directories in %s", (command, cwd) => {
		expect(parseExecCommand(command)?.calls).toEqual([{ ...run, cwd }]);
	});

	test.each([
		"codex --help exec", "codex exec --help", "codex e -h", "codex exec --version", "codex --version",
		"codex exec help", "codex exec review -h", "codex login", "codex review", "mycodex exec",
		"echo codex exec", 'grep "codex exec"', "'codex exec'", 'git commit -m "note; codex exec x"',
		"echo ok # codex exec", "# codex exec\n# codex e", "REM codex exec", "rem note; codex exec", "<#\ncodex exec\n#>",
		"cat <<'NOTE'\ncodex exec 'just text'\nNOTE", "git commit -F - <<EOF\nnote\ncodex exec\nEOF",
	])("ignores %s", (command) => {
		expect(parseExecCommand(command)).toBeNull();
	});

	test("skips notes and attaches only the run's own heredoc", () => {
		const command = "cat <<NOTE\ncodex exec fake\nNOTE\ncodex exec - <<'EOF'\nfix this\ncodex exec is text\nEOF\ncodex e next";
		expect(parseExecCommand(command)).toEqual({
			open: false, calls: [{ ...run, prompt: "fix this\ncodex exec is text" }, { ...run, prompt: "next" }],
		});
	});

	test("associates multiple heredocs on one line in order", () => {
		expect(parseExecCommand("codex exec <<A; codex e - <<\"B\"\r\none\r\nA\r\ntwo\r\nB")?.calls).toEqual([
			{ ...run, prompt: "one" }, { ...run, prompt: "two" },
		]);
	});

	test("strips tabs only for <<- and hides unterminated heredoc bodies", () => {
		expect(parseExecCommand("codex e - <<-END\n\tkeep\n\tEND\ncat <<NOTE\ncodex exec fake")?.calls).toEqual([
			{ ...run, prompt: "keep" },
		]);
	});

	test.each([
		"for f in a b; do codex exec $f; done",
		"while read line; do codex exec -; done",
		"function work { codex e - }",
		"work() { codex exec -; }; work",
		"foreach ($f in $files) { & codex.exe exec $f }",
		"for %f in (a b) do codex.cmd exec %f",
		"cat tasks | xargs -P 4 -n 1 codex exec",
		"cat tasks | xargs -I {} codex exec 'check {}'",
		"cat tasks | xargs -IITEM codex e ITEM",
	])("marks repeatable calls open in %s", (command) => {
		expect(parseExecCommand(command)).toEqual({ open: true, calls: [run] });
	});

	test("does not infer repetition from prompt words or unrelated commands", () => {
		expect(parseExecCommand("echo for | xargs echo; codex exec 'function loop'")?.open).toBe(false);
		expect(parseExecCommand("for f in a b; do echo $f; done; codex e once")?.open).toBe(false);
		expect(parseExecCommand("for %f in (a b) do echo %f\ncodex e once")?.open).toBe(false);
	});

	test("tracks a literal cd inside a loop body", () => {
		expect(parseExecCommand("for f in a b; do cd /c/src && codex e $f; done")).toEqual({
			open: true, calls: [{ ...run, cwd: "C:\\src" }],
		});
	});

	test.each([
		["cd ~/work && codex exec x", null],
		["codex exec -C sub x", null],
		["cd C:/a/b && codex exec -C sub x", "C:\\a\\b\\sub"],
		["cd C:/a/b && cd ../c && codex exec x", "C:\\a\\c"],
		["cd /srv/app && codex exec -C web x", "/srv/app/web"],
	])("knows the folder only when the command says it: %s", (command, cwd) => {
		expect(parseExecCommand(command)?.calls[0]?.cwd).toBe(cwd);
	});

	test.each(["date && time codex exec x", "nohup codex exec x &", "if codex exec x; then echo ok; fi", "timeout -k 5 60 codex exec x"])("sees the run in %s", (command) => {
		expect(parseExecCommand(command)?.calls).toHaveLength(1);
	});

	test("scans a 200 KiB command in under 100 ms", () => {
		const command = "echo '" + "codex exec ; ".repeat(16000) + "'; codex e real";
		const start = performance.now();
		const result = parseExecCommand(command);
		const elapsed = performance.now() - start;
		expect(result?.calls).toEqual([{ ...run, prompt: "real" }]);
		expect(elapsed).toBeLessThan(100);
	});
});
