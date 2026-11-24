/** Unknown namespaces are denied. Imported models use their authorized file route. */
export function localStorageScope(
  key: string
): { projectId: number } | "company" | null {
  if (
    !key ||
    key.includes("\\") ||
    key.split("/").some(p => !p || p === "." || p === "..")
  )
    return null;
  if (/^company\/logo_[\w.-]+$/.test(key)) return "company";
  const match = /^(?:drawings|documents|receipts)\/([1-9]\d*)\/.+/.exec(key);
  if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
  return { projectId: Number(match[1]) };
}
