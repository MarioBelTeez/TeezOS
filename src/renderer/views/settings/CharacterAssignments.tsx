import { Shuffle } from "lucide-react";
import { DEFAULT_CHARACTERS, MODEL_KEYS, WORKER_CHARACTERS, type CharacterChoice, type CharacterSettings, type ModelKey } from "../../../shared/agent-characters.ts";
import { ATLAS } from "../../agents/world/atlas.ts";
import castUrl from "../../agents/world/cast.png";
import { useSettings } from "../../state/settings.ts";
import { Button } from "./controls.tsx";

const labels: Record<ModelKey, string> = {
	opus: "Opus", sonnet: "Sonnet", haiku: "Haiku", fable: "Fable",
	astra: "Astra", sol: "Sol", terra: "Terra", luna: "Luna",
	gemini: "Gemini", claude: "Other Claude", codex: "Other GPT / Codex", other: "Other models",
};
const choices = [...WORKER_CHARACTERS, "random"] as const;
const title = (id: CharacterChoice) => id.charAt(0).toUpperCase() + id.slice(1);

function Portrait({ choice }: { choice: CharacterChoice }): React.JSX.Element {
	if (choice === "random") return <Shuffle className="size-5" aria-hidden />;
	const frame = ATLAS.cast[choice].poses.idle.frames[0]!;
	return <span aria-hidden className="block shrink-0" style={{
		backgroundImage: `url("${castUrl}")`, backgroundPosition: `-${frame.x}px -${frame.y}px`,
		width: frame.w, height: frame.h, imageRendering: "pixelated",
	}} />;
}

export function CharacterAssignments(): React.JSX.Element {
	const current = useSettings(s => s.settings?.modules.agents.characters ?? DEFAULT_CHARACTERS);
	const setModules = useSettings(s => s.setModules);
	const save = (characters: CharacterSettings) => setModules({ agents: { characters } });
	const randomize = () => {
		const next = { ...current };
		for (const key of MODEL_KEYS) next[key] = "random";
		save(next);
	};
	return (
		<div className="max-w-3xl">
			<p className="text-sm leading-relaxed text-muted">
				Choose a character for each model on the live map. Random picks separately for each agent, so two Opus agents can look different.
				The orchestrator keeps its own character.
			</p>
			<div className="my-4 flex flex-wrap gap-3">
				<Button onClick={randomize} disabled={MODEL_KEYS.every(key => current[key] === "random")}>Random for all</Button>
				<Button onClick={() => save(DEFAULT_CHARACTERS)} disabled={MODEL_KEYS.every(key => current[key] === DEFAULT_CHARACTERS[key])}>Restore defaults</Button>
			</div>
			<div className="overflow-x-auto">
				<table className="w-full min-w-[510px] table-fixed text-center">
					<thead>
						<tr className="border-b border-border font-mono text-[11px] text-muted">
							<th scope="col" className="w-32 text-left align-bottom pb-2 font-normal">Model</th>
							{choices.map(choice => <th key={choice} scope="col" className="pb-2 font-normal">
								<div className="flex h-12 items-center justify-center"><Portrait choice={choice} /></div>
								{title(choice)}
							</th>)}
						</tr>
					</thead>
					<tbody>
						{MODEL_KEYS.map(key => (
							<tr key={key} className="border-b border-border/60 hover:bg-surface">
								<th scope="row" className="text-left text-[13px] font-normal">{labels[key]}</th>
								{choices.map(choice => (
									<td key={choice} className="p-0">
										<label className={`flex h-9 cursor-pointer items-center justify-center hover:bg-red/10 ${current[key] === choice ? "bg-red/10" : ""}`} title={title(choice)}>
											<input type="radio" name={`character-${key}`} aria-label={`${labels[key]}, ${title(choice)}`}
												className="size-4 cursor-pointer accent-red-hot" checked={current[key] === choice}
												onChange={() => save({ ...current, [key]: choice })} />
										</label>
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}
