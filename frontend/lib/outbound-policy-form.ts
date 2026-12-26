import type { OutboundPolicyOut } from "./contracts.gen";

export const splitRules = (value: string) =>
  value
    .split(/\r?\n/)
    .map((rule) => rule.trim())
    .filter(Boolean);

export const joinRules = (rules: string[] = []) => rules.join("\n");

export const toDraft = (policy: OutboundPolicyOut) => ({
  sites: joinRules(policy.site_rules ?? []),
  ips: joinRules(policy.ip_rules ?? []),
});









export const fieldErrorsFromMessage = (message: string): { sites?: string; ips?: string } => {
  const result: { sites?: string; ips?: string } = {};
  for (const part of message.split("; ")) {
    const match = /(site_rules|ip_rules): (?:Value error, )?(.+)$/.exec(part.trim());
    if (!match) continue;
    if (match[1] === "site_rules") result.sites = match[2];
    else result.ips = match[2];
  }
  return result;
};
