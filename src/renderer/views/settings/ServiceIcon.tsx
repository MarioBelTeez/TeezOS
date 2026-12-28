import { siAtlassian, siBrave, siCloudflare, siGithub, siGitlab, siGooglechrome, siHuggingface, siLinear, siMongodb, siNeon, siNetlify, siNotion, siPaypal, siSentry, siStripe, siSupabase, siVercel, siZapier } from "simple-icons";

/** Brand logos by preset id (simple-icons, CC0). Services without one get their initial. */
const ICONS: Readonly<Record<string, { readonly path: string; readonly hex: string }>> = {
	atlassian: siAtlassian,
	"brave-search": siBrave,
	"chrome-devtools": siGooglechrome,
	cloudflare: siCloudflare,
	"cloudflare-docs": siCloudflare,
	github: siGithub,
	gitlab: siGitlab,
	huggingface: siHuggingface,
	linear: siLinear,
	mongodb: siMongodb,
	neon: siNeon,
	netlify: siNetlify,
	notion: siNotion,
	paypal: siPaypal,
	sentry: siSentry,
	stripe: siStripe,
	supabase: siSupabase,
	vercel: siVercel,
	zapier: siZapier,
};

/** On a white chip, so black logos show on every theme. */
export function ServiceIcon({ id, name }: { readonly id: string; readonly name: string }): React.JSX.Element {
	const icon = ICONS[id];
	return (
		<span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-white">
			{icon ? (
				<svg viewBox="0 0 24 24" className="size-3.5" fill={`#${icon.hex}`}>
					<path d={icon.path} />
				</svg>
			) : (
				<span className="font-condensed text-xs font-bold uppercase text-black">{name.charAt(0)}</span>
			)}
		</span>
	);
}
