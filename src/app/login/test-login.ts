// Keep the full OPS_USERS value on the server. Passwords may contain colons.
export function testLogin(users?: string) {
  for (const entry of users?.split(",") ?? []) {
    const separator = entry.indexOf(":");
    if (separator < 1) continue;
    const email = entry.slice(0, separator).trim();
    const password = entry.slice(separator + 1);
    if (/^[^@\s]+@[^@\s]+\.test$/i.test(email) && password) return { email, password };
  }
}
