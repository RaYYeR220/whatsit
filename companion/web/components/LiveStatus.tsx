import type { RoomStatus } from "@/lib/useRoom";

import styles from "./LiveStatus.module.css";

const LABEL: Record<RoomStatus, string> = {
  connecting: "Connecting to the room",
  live: "Live from the room",
  offline: "Room offline, retrying",
};

export function LiveStatus({ status, label }: { status: RoomStatus; label?: Partial<Record<RoomStatus, string>> }) {
  return (
    <p className={styles.status} data-status={status} role="status">
      <span className={styles.dot} aria-hidden />
      {label?.[status] ?? LABEL[status]}
    </p>
  );
}
