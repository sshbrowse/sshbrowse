import type { Connection } from "../../bindings/sshbrowse/internal/profile/models";

export type QuickOpenRow = { kind: "connect"; text: string } | { kind: "saved"; connection: Connection };

export function quickOpenResults(connections: Connection[], query: string) {
  const text = query.trim();
  const matches = connections
    .map((connection) => ({ connection, rank: quickOpenRank(connection, text) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank);
  const rows: QuickOpenRow[] = matches.map(({ connection }) => ({ kind: "saved", connection }));
  if (text) rows.unshift({ kind: "connect", text });

  // Only a unique exact match can take precedence over a typed destination.
  const selected = text && matches[0]?.rank === 0 && matches[1]?.rank !== 0 ? 1 : 0;
  return { rows, selected };
}

export function quickOpenRank(connection: Connection, needle: string): number {
  if (needle === "") {
    return 0;
  }

  const query = needle.toLowerCase();
  const name = connection.name.toLowerCase();
  const host = connection.host.toLowerCase();
  const alias = (connection.provenance?.sshConfigAlias ?? "").toLowerCase();
  // Import fills both Name and Host. Editing only Host leaves the old alias in Name.
  if (host === query || (name === query && name !== alias)) {
    return 0;
  }
  const fields = [connection.folder.toLowerCase(), name, host, alias].filter(Boolean);
  if (fields.some((field) => field.startsWith(query))) {
    return 1;
  }

  const haystack = fields.join(" ");
  if (haystack.includes(query)) {
    return 2;
  }

  let position = 0;
  for (const character of query) {
    position = haystack.indexOf(character, position);
    if (position < 0) {
      return -1;
    }
    position++;
  }
  return 3;
}
