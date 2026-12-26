import { translate } from "@/i18n/runtime";











export interface NotifyTemplate {
  key: string;
  label: string;

  channel: "custom" | "feishu" | "dingtalk" | "wecom" | "slack";
  hint: string;
  body: string;
}

export const NOTIFY_TEMPLATES: NotifyTemplate[] = [
  {
    key: "feishu-done",
    get label() {
      return translate("host:m_a4e51dec99b6");
    },
    channel: "feishu",
    get hint() {
      return translate("host:m_198946963b3b");
    },
    get body() {
      return translate("host:m_3925f26e2dae");
    },
  },
  {
    key: "dingtalk-done",
    get label() {
      return translate("host:m_8bddd2c9beb0");
    },
    channel: "dingtalk",
    get hint() {
      return translate("host:m_d3f9f00b2f18");
    },
    get body() {
      return translate("host:m_3925f26e2dae");
    },
  },
  {
    key: "empty-guard",
    get label() {
      return translate("host:m_8204ccbc8705");
    },
    channel: "feishu",
    get hint() {
      return translate("host:m_31f1c52ffae2");
    },
    get body() {
      return translate("host:m_3671736cd209");
    },
  },
  {
    key: "gateway-error",
    get label() {
      return translate("host:m_67f6ee28f483");
    },
    channel: "custom",
    get hint() {
      return translate("host:m_7cd8ca914331");
    },
    get body() {
      return translate("host:m_98acaf5551dc");
    },
  },
];
