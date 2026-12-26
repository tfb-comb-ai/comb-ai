// @ts-nocheck

export type BuilderPromptExampleKey =
    | 'stream'
    | 'funnel'
    | 'heatmap'
    | 'waterfall';


export type BuilderPromptExamples = Record<
    BuilderPromptExampleKey,
    string | null
>;
