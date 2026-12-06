import type { EntryTemplate } from "./api";
import type { IconName } from "./ui/Icon.svelte";

export const templateIcons = {
  empty: "lucide-key-round",
  server: "lucide-server",
  db: "lucide-database",
  site: "lucide-globe",
  token: "lucide-shield-keyhole",
  email: "lucide-mail",
} as const satisfies Record<EntryTemplate, IconName>;

const serviceIcons: Readonly<Record<string, IconName>> = {
  gmail: "lucide-mail",
  "proton mail": "lucide-mail-check",
  telegram: "lucide-send",
  discord: "lucide-message-circle",
  github: "lucide-github",
  gitlab: "lucide-gitlab",
  docker: "lucide-container",
  jira: "lucide-list-checks",
  postgresql: "lucide-database",
  cloudflare: "lucide-cloud",
  "google drive": "lucide-hard-drive",
  steam: "lucide-gamepad-2",
};

const servicePattern = new RegExp(
  String.raw`(?:^|[^\p{L}\p{N}])(${Object.keys(serviceIcons).join("|")})(?=$|[^\p{L}\p{N}])`,
  "iu",
);

export function entryIcon(title: string, template?: EntryTemplate): IconName {
  const service = servicePattern.exec(title)?.[1]?.toLowerCase();
  return (service && serviceIcons[service]) || templateIcons[template ?? "empty"];
}
