import { notifications } from "./notifications.service";

/** Thin compatibility layer over the notification centre: listing scans (throttled), and "delete" is a kept dismissal. */
export const alertsService = {
  list(userId: number, onlyUnread = false) {
    return notifications.list(userId, { unread: onlyUnread });
  },

  markRead(userId: number, id: number) {
    return notifications.markRead(userId, { id, read: true });
  },

  markAllRead(userId: number) {
    return notifications.markAllRead(userId);
  },

  /** DELETE /alerts/:id — nothing she was shown is destroyed; the finding is hidden and never raised again. */
  async remove(userId: number, id: number) {
    await notifications.dismiss(userId, { id, confirm: true });
  },
};
