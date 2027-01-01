/**
 * The services Settings → Connections offers to browse. Addresses and packages
 * were probed on 2026-12-28; add one only after checking it the same way.
 */

import type { Preset } from "./connections.ts";

export const CATEGORIES = ["Code", "Data", "Hosting", "Work", "Browser", "Search", "Business"] as const;
export type Category = (typeof CATEGORIES)[number];

/** A service at an address that signs you in through the browser. */
const oauth = (id: string, name: string, category: Category, url: string, blurb: string): Preset => ({ id, name, category, auth: "oauth", transport: "http", url, blurb, secrets: [] });

/** A service at an address that needs no key. */
const open = (id: string, name: string, category: Category, url: string, blurb: string): Preset => ({ id, name, category, auth: "none", transport: "http", url, blurb, secrets: [] });

const npx = (...args: readonly string[]): { readonly transport: "stdio"; readonly command: string; readonly args: readonly string[] } => ({ transport: "stdio", command: "npx", args: ["-y", ...args] });

export const CATALOG: readonly Preset[] = [
	{
		id: "github",
		name: "GitHub",
		category: "Code",
		auth: "key",
		blurb: "Repos, issues, pull requests and Actions, through GitHub's own MCP server.",
		transport: "http",
		url: "https://api.githubcopilot.com/mcp/",
		secrets: [{ key: "GITHUB_TOKEN", label: "Personal access token", hint: "Fine-grained, with only the repos and rights you want AIs to have." }],
		bearerKey: "GITHUB_TOKEN",
		keyUrl: "https://github.com/settings/personal-access-tokens/new",
	},
	oauth("gitlab", "GitLab", "Code", "https://gitlab.com/api/v4/mcp", "Projects, issues and merge requests."),
	oauth("sentry", "Sentry", "Code", "https://mcp.sentry.dev/mcp", "Errors and performance issues from your apps."),
	{
		id: "context7",
		name: "Context7",
		category: "Code",
		auth: "none",
		blurb: "Current docs and code examples for libraries and frameworks. Works without a key.",
		transport: "http",
		url: "https://mcp.context7.com/mcp",
		secrets: [{ key: "CONTEXT7_API_KEY", label: "API key", hint: "Optional: raises the rate limit.", optional: true }],
		bearerKey: "CONTEXT7_API_KEY",
		keyUrl: "https://context7.com/dashboard",
	},
	open("deepwiki", "DeepWiki", "Code", "https://mcp.deepwiki.com/mcp", "Ask questions about any public GitHub repository."),
	open("huggingface", "Hugging Face", "Code", "https://huggingface.co/mcp", "Search models, datasets and papers."),
	{
		id: "supabase",
		name: "Supabase",
		category: "Data",
		auth: "key",
		blurb: "Your projects' tables, SQL, logs and docs. Read-only: AIs can look, not change.",
		...npx("@supabase/mcp-server-supabase@latest", "--read-only"),
		secrets: [{ key: "SUPABASE_ACCESS_TOKEN", label: "Access token", hint: "Account → Access Tokens in the Supabase dashboard." }],
		keyUrl: "https://supabase.com/dashboard/account/tokens",
	},
	oauth("neon", "Neon", "Data", "https://mcp.neon.tech/mcp", "Serverless Postgres: projects, branches and queries."),
	{
		id: "mongodb",
		name: "MongoDB",
		category: "Data",
		auth: "key",
		blurb: "Query your databases. Read-only.",
		...npx("mongodb-mcp-server@latest", "--readOnly"),
		secrets: [{ key: "MDB_MCP_CONNECTION_STRING", label: "Connection string", hint: "mongodb+srv://…" }],
	},
	oauth("vercel", "Vercel", "Hosting", "https://mcp.vercel.com", "Deployments, logs and projects."),
	oauth("netlify", "Netlify", "Hosting", "https://netlify-mcp.netlify.app/mcp", "Sites and deploys."),
	oauth("cloudflare", "Cloudflare", "Hosting", "https://observability.mcp.cloudflare.com/mcp", "Logs and analytics for your Workers."),
	open("cloudflare-docs", "Cloudflare Docs", "Hosting", "https://docs.mcp.cloudflare.com/mcp", "Search Cloudflare's documentation."),
	oauth("notion", "Notion", "Work", "https://mcp.notion.com/mcp", "Pages and databases."),
	oauth("linear", "Linear", "Work", "https://mcp.linear.app/mcp", "Issues, projects and cycles."),
	oauth("atlassian", "Atlassian", "Work", "https://mcp.atlassian.com/v1/mcp", "Jira and Confluence."),
	oauth("zapier", "Zapier", "Work", "https://mcp.zapier.com/api/mcp/mcp", "Actions in thousands of apps, chosen in Zapier."),
	{
		id: "obscura",
		name: "Obscura",
		category: "Browser",
		auth: "none",
		blurb: "A browser with no window that AIs can drive: open pages, click, fill forms, take screenshots.",
		transport: "stdio",
		command: "obscura",
		args: ["mcp"],
		secrets: [],
		requires: "Press Install, or get it from github.com/h4ckf0r0day/obscura.",
	},
	{
		id: "teezdive",
		name: "TeezDive",
		category: "Browser",
		auth: "none",
		blurb: "Desktop screen copilot: observe windows, draw click-through Guidance highlights, and act through a Safety Gate.",
		transport: "stdio",
		command: "teezdive-mcp",
		args: [],
		secrets: [],
		requires: "Build github.com/MarioBelTeez/TeezDive (auto-detected from PATH or ~/Projects/teezdive).",
	},
	{ id: "playwright", name: "Playwright", category: "Browser", auth: "none", blurb: "Microsoft's browser automation: open, click, type, screenshot.", ...npx("@playwright/mcp@latest"), secrets: [] },
	{ id: "chrome-devtools", name: "Chrome DevTools", category: "Browser", auth: "none", blurb: "Inspect pages, console, network and performance in Chrome.", ...npx("chrome-devtools-mcp@latest"), secrets: [] },
	{
		id: "firecrawl",
		name: "Firecrawl",
		category: "Browser",
		auth: "key",
		blurb: "Turn websites into clean text.",
		...npx("firecrawl-mcp"),
		secrets: [{ key: "FIRECRAWL_API_KEY", label: "API key", hint: "From your Firecrawl dashboard." }],
		keyUrl: "https://www.firecrawl.dev/app/api-keys",
	},
	{
		id: "brave-search",
		name: "Brave Search",
		category: "Search",
		auth: "key",
		blurb: "Web, news and image search for AIs that have no search of their own.",
		...npx("@brave/brave-search-mcp-server"),
		secrets: [{ key: "BRAVE_API_KEY", label: "API key", hint: "The free plan is enough to start." }],
		keyUrl: "https://api-dashboard.search.brave.com/app/keys",
	},
	open("exa", "Exa", "Search", "https://mcp.exa.ai/mcp", "Web search made for AIs."),
	oauth("stripe", "Stripe", "Business", "https://mcp.stripe.com", "Payments, customers and invoices."),
	oauth("paypal", "PayPal", "Business", "https://mcp.paypal.com/mcp", "Invoices and transactions."),
];
