import type { REASONS } from "@/lib/assistant/feedback";
import { t } from "@/lib/assistant/text";


export const reasonLabel = (reason: (typeof REASONS)[number]): string =>
  ({
    wrong_number: t.feedbackReasonWrongNumber,
    wrong_definition: t.feedbackReasonWrongDefinition,
    misunderstood: t.feedbackReasonMisunderstood,
    slow: t.feedbackReasonSlow,
    other: t.feedbackReasonOther,
  })[reason]();
