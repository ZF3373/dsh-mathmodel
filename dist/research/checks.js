import { readIdeas } from '../ideation/state.js';
import { readExperiment } from '../experiment/state.js';
/**
 * 科研流水线三个新阶段的产物体检。
 * 只在 research 模板下跑：contest 项目没有想法档案与实验闭环，不该被这些条目打扰。
 */
export async function runResearchChecks(root, project, review, research, signal) {
    const issues = [];
    const archive = await readIdeas(root, signal);
    const experiment = await readExperiment(root, signal);
    if (archive.ideas.length === 0) {
        issues.push({
            code: 'IDEA_THIN',
            severity: 'warn',
            message: '还没有生成任何研究想法',
            hint: '在面板「研究」页点「生成想法」，或调 mma_guide(topic="ideation") 看选题规范',
        });
    }
    else if (archive.ideas.every((idea) => idea.novel === undefined)) {
        issues.push({
            code: 'NOVELTY_UNCHECKED',
            severity: 'warn',
            file: '.mma/ideas.json',
            message: `${archive.ideas.length} 个想法都还没做新颖性验证`,
            hint: '挑总分最高的想法跑一轮新颖性检索，撞车的想法不值得往下投入',
        });
    }
    const chosen = archive.ideas.find((idea) => idea.novel === false);
    if (chosen !== undefined && experiment?.idea === chosen.name) {
        issues.push({
            code: 'IDEA_NOT_NOVEL',
            severity: 'error',
            file: '.mma/ideas.json',
            message: `正在实验的想法「${chosen.title}」被判定与已有工作显著重叠`,
            hint: '换一条判新颖的想法，或按检索命中的文献把差异写进贡献点再重判',
        });
    }
    if (experiment !== null) {
        const failed = experiment.runs.filter((run) => run.status !== 'passed');
        const last = experiment.runs[experiment.runs.length - 1];
        if (last !== undefined && last.status !== 'passed') {
            issues.push({
                code: 'EXPERIMENT_FAILED',
                severity: 'error',
                file: '.mma/experiment.json',
                message: `第 ${last.run} 次运行${last.status === 'timeout' ? '超时' : `失败（exit ${String(last.exitCode)}）`}`,
                hint: last.stderrTail.trim().length > 0 ? `stderr 末尾：${last.stderrTail.trim().slice(0, 200)}` : '在面板「实验」页看完整日志，改脚本后重跑',
            });
        }
        else if (failed.length > 0) {
            issues.push({
                code: 'EXPERIMENT_FAILED',
                severity: 'warn',
                file: '.mma/experiment.json',
                message: `${failed.length} 次运行没通过，最后一次已通过`,
                hint: '确认失败那几次是有意为之的对照，否则补跑或在报告里说明',
            });
        }
        const passed = experiment.runs.filter((run) => run.status === 'passed');
        if (passed.length > 0 && passed.every((run) => run.recordedKeys.length === 0)) {
            issues.push({
                code: 'EXPERIMENT_UNRECORDED',
                severity: 'warn',
                file: '.mma/experiment.json',
                message: `${passed.length} 次运行都成功，但没有登记任何指标`,
                hint: '脚本要把结果写进 <out_dir>/final_info.json，面板才能自动登记进 results/registry.json',
            });
        }
        if (!experiment.completed && experiment.runs.length >= research.experimentMaxRuns) {
            issues.push({
                code: 'EXPERIMENT_UNRECORDED',
                severity: 'warn',
                file: '.mma/experiment.json',
                message: `已跑满 ${research.experimentMaxRuns} 次上限但闭环未标记完成`,
                hint: '在面板点「生成报告」收尾，或调大 experimentMaxRuns 后继续',
            });
        }
    }
    const latest = [...(review?.rounds ?? [])].sort((a, b) => a.round - b.round).pop();
    if (latest?.ethicalConcerns === true) {
        issues.push({
            code: 'REVIEW_ETHICS',
            severity: 'error',
            file: '.mma/review.json',
            message: `第 ${latest.round} 轮审稿标记了伦理问题`,
            hint: '在正文加伦理声明段落并说明数据处理边界，然后重跑一轮审稿',
        });
    }
    return issues;
}
