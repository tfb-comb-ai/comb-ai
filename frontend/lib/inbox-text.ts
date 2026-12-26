import { translate } from "@/i18n/runtime";

import type { InboxNotice, InboxTodo } from "./contracts.gen";


export const inboxText = {
  center: () => translate("host:m_18b7db54924f"),
  notices: () => translate("host:m_4b6ded8a7f18"),
  unread: () => translate("host:m_6d27637959cc"),
  unreadItem: () => translate("host:m_4d0680f9efae"),
  readAll: () => translate("host:m_231cbc4337c5"),
  noNotices: () => translate("host:m_595ced8aee4b"),
  deployment: () => translate("host:m_c7dbd4d27f70"),
  title: () => translate("host:m_999a459c3f3f"),
  count: (v0: number) => translate("host:m_255b823e4138", { v0 }),
  empty: () => translate("host:m_6caec6c6aa66"),
  failedToLoad: () => translate("host:m_dde1ade29402"),
  retry: () => translate("host:m_b8784c8dd563"),
  gone: () => translate("host:m_5939a4fd1045"),
  platform: () => translate("host:m_910887705c7a"),
  kind: {
    approve: () => translate("host:m_c7b316bb4df6"),
    returned: () => translate("host:m_43d9d600daa3"),
    failed: () => translate("host:m_29f6eaff89e5"),
    import_data: () => translate("host:m_7d9e55ee4a7e"),
    sso_pending: () => translate("host:m_2cd97fa5be01"),
    row_policy_stale: () => translate("host:m_046a678dbe96"),
  } satisfies Record<InboxTodo["kind"], () => string>,
  stale: {
    failed: () => translate("host:m_8cd8dfd08f6d"),
    stale: () => translate("host:m_2d97465d1d24"),
    paused: () => translate("host:m_ef8cb2bec4ee"),
  } satisfies Record<NonNullable<InboxTodo["stale"]>, () => string>,
  notice: {
    approved: () => translate("host:m_9a7e9912f483"),
    returned: () => translate("host:m_43d9d600daa3"),
    live: () => translate("host:m_dc1d88dc378c"),
    live_failed: () => translate("host:m_29f6eaff89e5"),
    build_failed: () => translate("host:m_f4be761aba16"),
    imported: () => translate("host:m_d613fefae300"),
    import_failed: () => translate("host:m_01aaebc96af1"),
    data_applied: () => translate("host:m_6a7e2b31d358"),
  } satisfies Record<InboxNotice["kind"], () => string>,
};
