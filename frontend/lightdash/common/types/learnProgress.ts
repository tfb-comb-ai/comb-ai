// @ts-nocheck




export type LearnProgress = {

    completed: string[];

    started: string[];

    lastStarted: string | null;
};

export type ApiLearnProgressResponse = {
    status: 'ok';
    results: LearnProgress;
};






export type MergeLearnProgressRequest = LearnProgress;
