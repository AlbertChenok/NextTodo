import { useView } from "../session";
import type { Connection } from "../sync/socket";
import { tr } from "../i18n";

/** Says that changes wait for the network, when they do. */
export function ConnectionNote({ connection }: { connection: Connection }) {
  const { pending } = useView();
  if (connection !== "offline") return null;
  return <p className="status-note">{tr("离线{{v1}}", { v1: pending ? tr("，{{count}} 项改动将在联网后同步", { count: pending }) : tr("，改动将在联网后同步") })}</p>;
}
