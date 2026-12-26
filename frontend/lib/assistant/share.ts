
export const shareLink = (origin: string, token: string): string =>
  `${origin}/ai/share?token=${encodeURIComponent(token)}`;







export function secretWhere(warning: string): string {
  const matched = /^疑似带着密钥：(.+?)。分享或发布/.exec(warning.trim());
  return matched ? matched[1] : warning.trim();
}
