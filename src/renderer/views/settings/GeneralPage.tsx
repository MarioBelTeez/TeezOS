import { useEffect, useState } from "react";
import { useSettings } from "../../state/settings.ts";
import { useUi } from "../../state/ui.ts";
import { DEFAULT_THEME_ID } from "../../../shared/themes.ts";
import {
	BOOT_SOUND_OPTIONS,
	DEFAULT_BOOT_SOUND,
	DEFAULT_SOUND_PACK,
	DEFAULT_SOUND_VOLUME,
	SOUND_PACK_OPTIONS,
	type BootSoundId,
	type SoundPackId,
} from "../../../shared/sound.ts";
import { Button, NumberField, Row, Section, Select, Toggle } from "./controls.tsx";
import { StartupSection } from "./StartupSection.tsx";
import { ThemePicker } from "./ThemePicker.tsx";
import { isWindows } from "../../platform.ts";

const START_LABEL = isWindows ? "Start with Windows" : "Start at login";

/** How TeezAI looks and behaves as an app: theme, sound, notifications, starting at login, and first-run setup/tutorial. */
export function GeneralPage(): React.JSX.Element | null {
	const notify = useSettings((s) => s.settings?.agent.notify ?? true);
	const setAgent = useSettings((s) => s.setAgent);
	const theme = useSettings((s) => s.settings?.layout.theme ?? DEFAULT_THEME_ID);
	const soundPack = useSettings((s) => s.settings?.layout.soundPack ?? DEFAULT_SOUND_PACK);
	const bootSound = useSettings((s) => s.settings?.layout.bootSound ?? DEFAULT_BOOT_SOUND);
	const soundVolume = useSettings((s) => s.settings?.layout.soundVolume ?? DEFAULT_SOUND_VOLUME);
	const setLayout = useSettings((s) => s.setLayout);
	const [atLogin, setAtLogin] = useState<boolean | null>(null);

	useEffect(() => {
		void window.teez.app.loginItem().then(setAtLogin);
	}, []);

	const packHint = SOUND_PACK_OPTIONS.find((p) => p.id === soundPack)?.hint;
	const bootHint = BOOT_SOUND_OPTIONS.find((b) => b.id === bootSound)?.hint;

	return (
		<>
		<Section title="Appearance">
			<ThemePicker value={theme} onChange={(id) => setLayout({ theme: id })} />
		</Section>
		<StartupSection />
		<Section title="Sound">
			<Row label="Interface sounds" hint={packHint}>
				<Select
					label="Interface sounds"
					value={soundPack}
					options={SOUND_PACK_OPTIONS}
					onChange={(id) => setLayout({ soundPack: id as SoundPackId })}
				/>
				<Button
					disabled={soundPack === "off"}
					onClick={() => void import("../../audio/sfx.ts").then((m) => m.playSfx("snap", { packOverride: soundPack === "off" ? "mechanical" : soundPack }))}
				>
					Preview
				</Button>
			</Row>
			<Row label="Startup sound" hint={bootHint}>
				<Select
					label="Startup sound"
					value={bootSound}
					options={BOOT_SOUND_OPTIONS}
					onChange={(id) => setLayout({ bootSound: id as BootSoundId })}
				/>
				<Button
					disabled={bootSound === "off"}
					onClick={() => void import("../../audio/sfx.ts").then((m) => bootSound !== "off" && m.playBootSound(bootSound))}
				>
					Preview
				</Button>
			</Row>
			<Row label="Volume" hint="Applies to both interface cues and startup foley.">
				<NumberField
					label="Sound volume"
					value={soundVolume}
					min={0}
					max={100}
					step={5}
					unit="%"
					onChange={(next) => setLayout({ soundVolume: next })}
				/>
			</Row>
		</Section>
		<Section title="App">
			<Row
				label="Notifications"
				hint="A chat finishing or waiting while TeezOS is in the background; the server on battery, a guest stopping, a failed backup, a sick pool or a full disk."
			>
				<Toggle value={notify} label="Notifications" onChange={(on) => setAgent({ notify: on })} />
			</Row>
			<Row label={START_LABEL} hint="Keeps run notifications from the server coming. Installed app only.">
				{atLogin === null ? (
					<span className="font-mono text-[11px] text-muted">not available in a dev run</span>
				) : (
					<Toggle value={atLogin} label={START_LABEL} onChange={(on) => void window.teez.app.loginItem(on).then(setAtLogin)} />
				)}
			</Row>
			<Row
				label="Onboarding & tutorial"
				hint="Set up a Starter Brain with preloaded skills, personalize Memories & North Star, or replay the interactive panel docking tutorial."
			>
				<Button
					onClick={() => {
						useUi.getState().setView("desk");
						useUi.getState().setDialog("onboarding");
					}}
				>
					Open setup &amp; tutorial…
				</Button>
			</Row>
		</Section>
		</>
	);
}
