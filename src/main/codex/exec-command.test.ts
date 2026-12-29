import { describe, expect, test } from "vitest";
import { parseExecCommand as parse, type ExecCall } from "./exec-command.ts";

/** Where the shell is has its own test: elsewhere it is where Codex works. */
const parseExecCommand = (command: string) => {
	const parsed = parse(command);
	return parsed && { ...parsed, calls: parsed.calls.map(({ shellCwd: _, ...call }) => call) };
};

const run: Omit<ExecCall, "shellCwd"> = {
	kind: "run", model: "", prompt: null, promptParts: null, promptFile: null, cwd: null, resumeId: null, resumeLast: false,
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
		'codex exec "$a ${b} $(cat input)"', "codex exec $(cat input)", 'codex exec "$(cat input)"',
		"codex exec $(echo a; codex exec fake)", "codex exec < $file",
	])("leaves unknown input unresolved for %s", (command) => {
		expect(parseExecCommand(command)).toEqual({ open: false, calls: [run] });
	});

	test.each([
		['"fix $file"', ["fix", ""]],
		['"Agent $1. Do X in ${dir} now"', ["Agent", ". Do X in", "now"]],
		['"read $env:FILE then $(cat "$(pwd)/a") please"', ["read", "then", "please"]],
		["'keep $this '${name}suffix", ["keep $this", "suffix"]],
		['"use \\$literal and $x$y here"', ["use $literal and", "here"]],
		['"update %FILE% now"', ["update", "now"]],
		['"$file: fix it"', ["", ": fix it"]],
		['"$a$b then $c"', ["", "then", ""]],
		['"before $(echo \')\'; codex exec example) after"', ["before", "after"]],
	] as const)("retains only literal prompt fragments in %s", (arg, promptParts) => {
		expect(parseExecCommand("codex exec " + arg)?.calls).toEqual([{ ...run, promptParts }]);
	});

	test.each([
		'$answer = codex exec "x"', '$x = & codex exec "x"', '$answer=codex exec "x"',
		'out=$(codex exec "x")', 'out="$(codex exec "x")"', 'echo $(codex exec "x")',
		'printf "%s" "output: $(codex exec "x")"', '$x = $(codex exec "x")',
	])("finds captured output in %s", (command) => {
		expect(parseExecCommand(command)).toEqual({ open: false, calls: [{ ...run, prompt: "x" }] });
	});

	test("keeps substitutions ordered and local to their shell", () => {
		expect(parseExecCommand("cd /srv && echo $(cd one; codex e first) $(codex exec second); codex e third")?.calls).toEqual([
			{ ...run, cwd: "/srv/one", prompt: "first" }, { ...run, cwd: "/srv", prompt: "second" },
			{ ...run, cwd: "/srv", prompt: "third" },
		]);
	});

	test.each([
		'cmd /c codex exec "fix tests"', 'cmd.exe /d /c codex.cmd exec "fix tests"',
		'cmd /c "codex.cmd exec "fix tests""', 'CMD.EXE /D /S /C "codex.cmd exec \\"fix tests\\""',
		'cmd /c ""C:\\tool bin\\codex.cmd" exec "fix tests""',
		'bash -c "codex exec \'fix tests\'"', 'sh -lc \'codex exec "fix tests"\'',
		'powershell -Command "codex exec \'fix tests\'"',
		'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "codex exec \'fix tests\'"',
		'pwsh -nop -w Hidden -ep Bypass -NonInteractive -c "codex exec \'fix tests\'"', 'pwsh -c \'& codex exec "fix tests"\'',
		'cmd /c bash -c \'codex exec "fix tests"\'',
	])("unwraps %s", (command) => {
		expect(parseExecCommand(command)?.calls).toEqual([{ ...run, prompt: "fix tests" }]);
	});

	test("preserves quotes around cmd arguments inside the outer command quotes", () => {
		expect(parseExecCommand('cmd /c "codex exec "note; codex exec   example"" && codex e next')?.calls).toEqual([
			{ ...run, prompt: "note; codex exec   example" }, { ...run, prompt: "next" },
		]);
	});

	test("passes cwd and repetition through shells without leaking inner cd", () => {
		expect(parseExecCommand("cd /srv && sh -c 'cd sub; for f in a b; do codex e $f; done'; codex e once")).toEqual({
			open: true, calls: [{ ...run, cwd: "/srv/sub" }, { ...run, cwd: "/srv", prompt: "once" }],
		});
	});

	test.each([
		'echo "codex exec example"', "echo '$(codex exec example)'", 'out="$(echo "codex exec example")"',
		'$answer = "codex exec example"', 'echo "\\$(codex exec example)"', 'cmd /c "echo codex exec example"',
		"bash -c 'echo hi' 'codex exec example'", 'pwsh -File "codex exec example"',
		"cmd /c ".repeat(10) + "codex exec too-deep",
		"Write-Output @'\nIt's an example\ncodex exec example\n'@", 'Write-Output @"\na " quote\ncodex exec example\n"@',
		"@'\nIt's an example\ncodex exec example", 'echo "$(codex exec unclosed"',
	])("does not run example text in %s", (command) => {
		expect(parseExecCommand(command)).toBeNull();
	});

	test("treats here-strings as single prompts and resumes parsing after the terminator", () => {
		const command = "@'\r\nIt's $text\r\ncodex exec example\r\n'@ | codex exec -; codex e @\"\nuse \"quotes\"\n\"@\ncodex e next";
		expect(parseExecCommand(command)?.calls).toEqual([
			{ ...run, prompt: "It's $text\ncodex exec example" }, { ...run, prompt: 'use "quotes"' }, { ...run, prompt: "next" },
		]);
	});

	test("expands only unquoted heredocs and double-quoted here-strings", () => {
		const body = "Agent $1. Do X in ${dir} now\n$(echo hi)";
		const promptParts = ["Agent", ". Do X in", "now", ""];
		expect(parseExecCommand(`codex e - <<EOF\n${body}\nEOF\ncodex e <<"EOF"\n${body}\nEOF\ncodex e @"\n${body}\n"@`)?.calls).toEqual([
			{ ...run, promptParts }, { ...run, prompt: body }, { ...run, promptParts },
		]);
	});

	test("treats here-string keywords and escaped heredoc delimiters literally", () => {
		expect(parseExecCommand("codex e @'\nhelp\n'@\ncodex e <<\\EOF\n$x\nEOF\ncodex e next")?.calls).toEqual([
			{ ...run, prompt: "help" }, { ...run, prompt: "$x" }, { ...run, prompt: "next" },
		]);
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
		["cd ~/work && codex exec x", "~/work"],
		["codex exec -C sub x", "sub"],
		["codex exec --cd=../x x", "../x"],
		["cd ~/work && codex exec -C sub x", "~/work/sub"],
		["cd /srv && codex exec -C ~/work/sub x", "~/work/sub"],
		["codex exec -C $(pwd) x", null],
		["cd $dir && codex exec -C sub x", null],
		["cd $dir && codex exec -C /srv/app x", "/srv/app"],
		["cd C:/a/b && codex exec -C sub x", "C:\\a\\b\\sub"],
		["cd C:/a/b && cd ../c && codex exec x", "C:\\a\\c"],
		["cd /srv/app && codex exec -C web x", "/srv/app/web"],
	])("preserves unresolved literal paths and joins known folders in %s", (command, cwd) => {
		expect(parseExecCommand(command)?.calls[0]?.cwd).toBe(cwd);
	});

	test.each(["date && time codex exec x", "nohup codex exec x &", "if codex exec x; then echo ok; fi", "timeout -k 5 60 codex exec x"])("sees the run in %s", (command) => {
		expect(parseExecCommand(command)?.calls).toHaveLength(1);
	});

	test("scans a 200 KiB command without freezing", () => {
		const command = "echo '" + "codex exec ; ".repeat(16000) + "'; codex e real";
		const start = performance.now();
		const result = parseExecCommand(command);
		const elapsed = performance.now() - start;
		expect(result?.calls).toEqual([{ ...run, prompt: "real" }]);
		expect(elapsed).toBeLessThan(500);
	});

	test.each([
		["assignment", '$answer = codex exec "', "x", '"'],
		["substitution", 'out="$(codex exec "', "x", '")"'],
		["unclosed substitutions", "echo ", "$(", ""],
		["cmd", 'cmd.exe /d /c "codex exec ', "x", '"'],
		["shell", "bash -c 'codex exec ", "x", "'"],
		["unclosed shell", 'pwsh -c "echo ', "x", ""],
		["here-string", "@'\n", "it's text\n", "'@ | codex e -"],
		["unclosed here-string", '@"\n', '"text\n', ""],
		["interpolation", 'codex e "', "a $v ", '"'],
		["unclosed interpolation", 'codex e "', "${", ""],
		["heredoc", "codex e <<EOF\n", "a $v\n", "EOF"],
		["unclosed heredoc", "codex e <<EOF\n", "a $v\n", ""],
		["relative cwd", "codex e -C ../", "x", " task"],
		["chained cd", "", "cd relative-folder-name; ", "codex e task"],
		["repeated captures", "", 'out="$(codex e x)"; ', ""],
		["repeated shell wrappers", "", "sh -lc 'codex e x'; ", ""],
		["repeated here-strings", "", "@'\ntext\n'@ | codex e -; ", ""],
	])("scans 200 KiB of %s without freezing", (_, prefix, chunk, suffix) => {
		const command = prefix + chunk.repeat(Math.ceil(204800 / chunk.length)) + suffix;
		const start = performance.now();
		parseExecCommand(command);
		expect(performance.now() - start).toBeLessThan(500);
	});

	test("takes the word after <<< for the prompt, not for a file", () => {
		expect(parseExecCommand("codex exec - <<< 'task.md'; codex exec - <<<\"fix $file\"; codex e next")?.calls).toEqual([
			{ ...run, prompt: "task.md" }, { ...run, promptParts: ["fix", ""] }, { ...run, prompt: "next" },
		]);
	});

	test("keeps a prompt of variables apart from the file beside it", () => {
		expect(parseExecCommand('codex exec "$prompt" < a.md; codex exec - < a.md')?.calls).toEqual([{ ...run, promptParts: ["", ""], promptFile: "a.md" }, { ...run, promptFile: "a.md" }]);
	});

	test("knows where the shell is apart from where Codex works", () => {
		expect(parse("cd sub && codex -C repo exec resume --last - < next.md")?.calls).toMatchObject([{ cwd: "sub/repo", shellCwd: "sub", promptFile: "next.md" }]);
		expect(parse("codex exec -C repo - < next.md")?.calls).toMatchObject([{ cwd: "repo", shellCwd: null }]);
	});
});
