import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { GUIDE_TOPICS, isGuideTopic, readGuide } from '../guides.js';
export function guideTool(guidesDir) {
    return defineTool({
        name: 'mma_guide',
        description: '按主题取数学建模与论文写作规范（Markdown）。进入每个阶段前先取对应主题，再动手。\n' +
            `可用主题：${GUIDE_TOPICS.join('、')}。`,
        parameters: {
            topic: {
                type: 'string',
                enum: GUIDE_TOPICS,
                required: true,
                description: 'workflow=流程与目录约定；problem-analysis=赛题解读与子问题拆解；modeling=选型原则与公式规范；' +
                    'model-selection=选型决策树与逐类模型防错速查；coding=代码组织与结果登记；' +
                    'figure=图表与公式规范；result-analysis=灵敏度与误差分析；' +
                    'paper-structure=论文章节组织；writing=学术表达与润色；references=引用规范；' +
                    'translation=论文翻译；literature=文献整理；review=跨模型对抗审稿；experiment=实验闭环与消融',
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    topic: { type: 'string', required: true },
                    content: { type: 'string', required: true },
                },
            },
            render: (_args, value) => [{ type: 'text', text: value.content }],
        },
        async execute(args, exec) {
            if (!isGuideTopic(args.topic)) {
                throw new ToolArgsError([`topic 只能是：${GUIDE_TOPICS.join('、')}`]);
            }
            return { topic: args.topic, content: await readGuide(args.topic, guidesDir, exec.signal) };
        },
    });
}
