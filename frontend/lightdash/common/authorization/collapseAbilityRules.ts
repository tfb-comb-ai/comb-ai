// @ts-nocheck
import { type RawRuleOf } from '@casl/ability';
import { type MemberAbility } from './types';

type MemberRule = RawRuleOf<MemberAbility>;
type Conditions = Record<string, unknown>;


const stableStringify = (value: unknown): string => {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }
    const obj = value as Conditions;
    return `{${Object.keys(obj)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
        .join(',')}}`;
};

const isScalarString = (value: unknown): value is string =>
    typeof value === 'string';


























export const collapseAbilityRules = (rules: MemberRule[]): MemberRule[] => {
    if (rules.some((rule) => rule.inverted)) {
        return rules;
    }





    const groups = new Map<string, MemberRule[]>();
    for (const rule of rules) {
        const conditions = rule.conditions as Conditions | undefined;
        const shape = conditions
            ? Object.fromEntries(
                  Object.keys(conditions).map((key) => [
                      key,
                      isScalarString(conditions[key]) ? null : conditions[key],
                  ]),
              )
            : null;
        const groupKey = stableStringify([
            rule.action,
            rule.subject,
            rule.fields ?? null,
            shape,
        ]);
        const existing = groups.get(groupKey);
        if (existing) {
            existing.push(rule);
        } else {
            groups.set(groupKey, [rule]);
        }
    }

    return [...groups.values()].flatMap((group) => {
        const [first, ...rest] = group;
        if (rest.length === 0) {
            return [first];
        }

        const firstConditions = first.conditions as Conditions | undefined;

        if (!firstConditions) {
            return [first];
        }


        const varyingKeys = Object.keys(firstConditions).filter(
            (key) =>
                isScalarString(firstConditions[key]) &&
                group.some(
                    (rule) =>
                        (rule.conditions as Conditions)[key] !==
                        firstConditions[key],
                ),
        );

        if (varyingKeys.length === 0) {
            return [first];
        }
        if (varyingKeys.length > 1) {


            const seen = new Set<string>();
            return group.filter((rule) => {
                const id = stableStringify(rule.conditions ?? null);
                if (seen.has(id)) {
                    return false;
                }
                seen.add(id);
                return true;
            });
        }

        const [mergeKey] = varyingKeys;
        const values = [
            ...new Set(
                group.map(
                    (rule) =>
                        (rule.conditions as Conditions)[mergeKey] as string,
                ),
            ),
        ].sort();
        return [
            {
                ...first,
                conditions: { ...firstConditions, [mergeKey]: { $in: values } },
            },
        ];
    });
};
