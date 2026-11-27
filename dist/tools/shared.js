export const RESEARCH_DEFAULTS = {
    ideaCount: 6,
    ideaReflections: 3,
    literatureEngine: 'semanticscholar',
    noveltyRounds: 6,
    searchLimit: 10,
    experimentMaxRuns: 5,
    experimentMaxIters: 4,
    experimentTimeoutMs: 600_000,
    reviewEnsemble: 3,
    reviewReflections: 2,
    s2ApiKey: '',
};
/** 把可选的研究参数补齐成确定值；所有新能力的零配置依赖这里。 */
export function researchOptions(options) {
    return {
        ideaCount: options.ideaCount ?? RESEARCH_DEFAULTS.ideaCount,
        ideaReflections: options.ideaReflections ?? RESEARCH_DEFAULTS.ideaReflections,
        literatureEngine: options.literatureEngine ?? RESEARCH_DEFAULTS.literatureEngine,
        noveltyRounds: options.noveltyRounds ?? RESEARCH_DEFAULTS.noveltyRounds,
        searchLimit: options.searchLimit ?? RESEARCH_DEFAULTS.searchLimit,
        experimentMaxRuns: options.experimentMaxRuns ?? RESEARCH_DEFAULTS.experimentMaxRuns,
        experimentMaxIters: options.experimentMaxIters ?? RESEARCH_DEFAULTS.experimentMaxIters,
        experimentTimeoutMs: options.experimentTimeoutMs ?? RESEARCH_DEFAULTS.experimentTimeoutMs,
        reviewEnsemble: options.reviewEnsemble ?? RESEARCH_DEFAULTS.reviewEnsemble,
        reviewReflections: options.reviewReflections ?? RESEARCH_DEFAULTS.reviewReflections,
        s2ApiKey: options.s2ApiKey ?? RESEARCH_DEFAULTS.s2ApiKey,
    };
}
/** 各工具共用的参数手查。 */
export function requireDir(projectDir) {
    return projectDir.trim().length === 0 ? ['projectDir 不能为空'] : [];
}
/** 阶段对象的字段。mma_init 里必填，mma_check 的输出里可选（scope=translate 不返回）。 */
export const STAGE_PROPERTIES = {
    current: { type: 'string', enum: ['modeling', 'coding', 'writing', 'verify'], required: true },
    passed: { type: 'boolean', required: true },
    missing: { type: 'array', required: true, items: { type: 'string' } },
};
export const STAGE_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: true,
    properties: STAGE_PROPERTIES,
};
export const ISSUE_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        code: { type: 'string', required: true },
        severity: { type: 'string', enum: ['error', 'warn'], required: true, description: 'error 必须修；warn 建议处理' },
        file: { type: 'string', description: '相对项目根' },
        line: { type: 'integer' },
        message: { type: 'string', required: true },
        hint: { type: 'string', required: true, description: '怎么修' },
    },
};
