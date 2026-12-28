/** Nigerian mobile numbers to E.164. Returns null when the number is not a valid mobile. */
export function normalisePhone(input: string): string | null {
  const d = input.replace(/[\s().-]/g, "");
  const m = /^(?:\+?234|0)?([789][01]\d{8})$/.exec(d);
  return m ? `+234${m[1]}` : null;
}
export const localPhone = (e164: string): string => e164.replace(/^\+234/, "0");
export const maskPhone = (e164: string): string => `•••• ••• ${e164.slice(-4)}`;

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  return `${user.slice(0, Math.min(2, user.length - 1) || 1)}${"•".repeat(Math.max(3, user.length - 2))}@${domain}`;
}
