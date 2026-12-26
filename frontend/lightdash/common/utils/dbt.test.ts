// @ts-nocheck
import { validateDbtSelector } from './dbt';

describe('validateDbtSelector', () => {
    it('should allow valid selectors', () => {
        const validSelectors = [
            'model_name',
            'tag:daily',
            'my_model+',
            '+my_model',
            'folder.model',
            'model_123',
            'model-name',
            'model:staging',
            'model_name_with_underscore',
            '*_wildcard_*',
            'middle_wild*card',
            '@my_model',
            'events +customers tag:lightdash',
            'model/name',
        ];

        validSelectors.forEach((selector) => {
            expect(validateDbtSelector(selector)).toBe(true);
        });
    });

    it('should reject invalid selectors', () => {
        const invalidSelectors = [
            'model\\name',
            'model$name',
            'model@name',
            'model@',
            'model;name',
            'model`name',
            'model"name',
        ];

        invalidSelectors.forEach((selector) => {
            expect(validateDbtSelector(selector)).toBe(false);
        });
    });
});
