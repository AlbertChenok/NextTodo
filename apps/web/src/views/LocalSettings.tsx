// Local mode's settings (docs/local.md): syncing through a drive, backups, and moving to a server.

import { useState } from "react";
import { app } from "../api/http";
import * as local from "../local";
import { useSession } from "../session";
import { forUser, useFeedback } from "../ui/feedback";
import { Help } from "../ui/help";
import { DriveSyncDialog, useDriveSync } from "./DriveSync";
import { LanGroup } from "./lan";
import { Action } from "../ui/controls";
import { BETWEEN, tr } from "../i18n";

/** In place of the account: the data is on this device, syncing it with others through a drive, its
 * backups, and how to move to a server. */
export function LocalMode() {
  const session = useSession();
  const { confirm, snack } = useFeedback();
  const [sync, load] = useDriveSync(false);
  const [syncing, setSyncing] = useState(false);
  const backup = async () => {
    try {
      const to = await local.backup(session.store);
      if (to) snack(tr("已备份到 {{to}}", { to }));
    } catch (e) {
      snack(forUser(tr("备份"), e));
    }
  };
  const restore = () =>
    local
      .restore((body) => confirm({ title: tr("用备份替换这台设备上的全部数据？"), body, ok: tr("恢复"), danger: true }), session)
      .catch((e) => snack(forUser(tr("恢复"), e)));
  const leave = async () => {
    const body = tr("本机数据保留在这台设备上，再次选择“在本机使用”即可继续使用。NextTodo 将重新启动。");
    if (!(await confirm({ title: tr("改用服务器？"), body, ok: tr("改用服务器") }))) return;
    await local.leave(session).catch((e) => snack(forUser(tr("改用服务器"), e)));
  };
  return (
    <>
      <p className="empty">
        {tr("{{v1}}请定期备份，换设备时用备份恢复。", { v1: sync?.drive ? tr("数据存在这台设备上，通过网盘与其他设备同步。") : tr("数据只存在这台设备上，可通过网盘与其他设备同步。") })}
        {BETWEEN}
        <Help to="local">{tr("说明")}</Help>
      </p>
      <div className="group">
        <Action label={tr("借网盘同步")} value={sync ? (sync.drive ? tr("已开启") : tr("未开启")) : undefined} onClick={() => setSyncing(true)} />
        <Action label={tr("备份")} onClick={backup} />
        <Action label={tr("恢复")} onClick={restore} />
        <Action label={tr("改用服务器")} onClick={leave} />
      </div>
      {app === "desktop" && <LanGroup />}
      {syncing && <DriveSyncDialog onClose={() => (setSyncing(false), void load())} />}
    </>
  );
}
