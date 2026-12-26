// @ts-nocheck
import { type AbilityBuilder } from '@casl/ability';
import { type MemberAbility } from './types';






export const getPermissionsFromAbilityRules = (
    rules: AbilityBuilder<MemberAbility>['rules'],
): string[] => [
    ...new Set(
        rules.flatMap((rule) => {
            const actions = Array.isArray(rule.action)
                ? rule.action
                : [rule.action];
            const subjects = Array.isArray(rule.subject)
                ? rule.subject
                : [rule.subject];
            return actions.flatMap((action) =>
                subjects.map((ruleSubject) => `${action}:${ruleSubject}`),
            );
        }),
    ),
];
