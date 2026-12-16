import type { Connection } from "../../bindings/sshbrowse/internal/profile/models";
import { connectionAddress } from "./sidebarActions.ts";

export type JumpMethod = "SSH config" | "Saved host" | "ProxyJump";

export function jumpRoute(method: JumpMethod, draft: Connection) {
  return {
    jumpConnectionId: method === "Saved host" ? draft.jumpConnectionId : "",
    jumpHost: method === "ProxyJump" ? draft.jumpHost.trim() : "",
  };
}

// A term can match a different field from the others, in any order.
export function jumpHostMatches(connections: Connection[], currentId: string, terms: string[]): Connection[] {
  const candidates = connections.filter((item) => item.id !== currentId);
  if (!terms.length) return candidates;

  const matches: { item: Connection; rank: number }[] = [];
  for (const item of candidates) {
    const fields = [item.name, item.folder, item.host, item.user, item.provenance?.sshConfigAlias ?? "", connectionAddress(item)]
      .map((value) => value.toLowerCase());
    let rank = 0;
    for (const term of terms) {
      if (fields.includes(term)) continue;
      if (fields.some((value) => value.startsWith(term))) rank++;
      else if (fields.some((value) => value.includes(term))) rank += 2;
      else {
        rank = -1;
        break;
      }
    }
    if (rank >= 0) matches.push({ item, rank });
  }
  return matches.sort((a, b) => a.rank - b.rank).map(({ item }) => item);
}

// CSS zoom scales pixel lengths; divide viewport bounds to keep a 16px screen inset.
export function connectionDialogBounds(width: number, height: number, scale: number) {
  return { width: (width - 32) / scale, height: (height - 32) / scale };
}
