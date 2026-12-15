import type { Connection } from "../bindings/sshbrowse/internal/profile/models.ts";
import type { Session, SessionStatus } from "../src/lib/tabs.ts";

export function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: "", name: "", folder: "", host: "example.invalid", user: "", port: 0,
    identityFile: "", jumpHost: "", agentForwarding: false, x11Forwarding: false, logOutput: false,
    localForwards: [], remoteForwards: [], dynamicForwards: [], provenance: null,
    ...overrides,
  };
}

export function session(
  id: number,
  name: string | null,
  status: SessionStatus = "live",
  processInstanceId: number | null = id + 100,
): Session {
  return { id, connection: name === null ? null : connection({ name }), command: "ssh", status, processInstanceId };
}

export function localSession(id: number, status?: SessionStatus, processInstanceId?: number | null) {
  return session(id, null, status, processInstanceId);
}
