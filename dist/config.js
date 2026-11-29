import Schema from '@deepseek-ai/schemastery';
export const LITERATURE_ENGINES = ['semanticscholar', 'openalex'];
// 必须是 Schemastery Schema，不能是普通对象。默认值写进 schema，部署方可在 cordis.yml 覆盖。
// 所有字段都有默认值：不写任何 config 也能装完即用，面板会把生效值读出来展示。
export const Config = Schema.object({
    valueMatchDigits: Schema.number().min(2).max(10).default(4),
    listLimit: Schema.number().min(2).default(6),
    maxIssues: Schema.number().min(10).default(200),
    untrackedMinDigits: Schema.number().min(3).max(10).default(5),
    maxReviewRounds: Schema.number().min(1).max(10).default(4),
    reviewPassScore: Schema.number().min(0).max(100).default(80),
    ideaCount: Schema.number().min(1).max(20).default(6),
    ideaReflections: Schema.number().min(1).max(6).default(3),
    literatureEngine: Schema.transform(Schema.string().default('semanticscholar'), (value) => {
        return LITERATURE_ENGINES.includes(value) ? value : 'semanticscholar';
    }),
    noveltyRounds: Schema.number().min(1).max(10).default(6),
    searchLimit: Schema.number().min(1).max(50).default(10),
    experimentMaxRuns: Schema.number().min(1).max(10).default(5),
    experimentMaxIters: Schema.number().min(1).max(10).default(4),
    experimentTimeoutMs: Schema.number().min(5_000).max(3_600_000).default(600_000),
    reviewEnsemble: Schema.number().min(1).max(5).default(3),
    reviewReflections: Schema.number().min(1).max(5).default(2),
    s2ApiKey: Schema.string().default(''),
    contestPageLimit: Schema.number().min(5).max(100).default(20),
});
