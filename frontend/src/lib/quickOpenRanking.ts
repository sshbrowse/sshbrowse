import type { Connection } from "../../bindings/sshbrowse/internal/profile/models";

export function quickOpenRank(connection: Connection, needle: string): number {
  if (needle === "") {
    return 0;
  }

  const query = needle.toLowerCase();
  const names = [connection.name, connection.host, connection.provenance?.sshConfigAlias ?? ""]
    .map((value) => value.toLowerCase());
  const fields = [connection.folder.toLowerCase(), ...names].filter(Boolean);
  if (names.includes(query)) {
    return 0;
  }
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
