var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
import { ToolArgsError } from '@deepseek-ai/dsh-tools';
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { MathModelError } from '../errors.js';
import { probeWorkspace } from '../probe.js';
import { RESEARCH_DEFAULTS, researchOptions } from '../tools/shared.js';
import { createWorkspaceFile, deleteWorkspaceFile, readWorkspaceText, renameWorkspaceFile, writeWorkspaceText } from './files.js';
import { ensureRetainPdfSideBySide, listRetainPdfLibrary, readRetainPdfFile } from '../retainpdf.js';
import { continueTranslation } from './translate.js';
import { runReview, reviewFixTasks } from './review.js';
import { replanFigure } from './figure.js';
import { generateIdeas, readIdeaBoard, refineIdea, removeIdea } from './ideation.js';
import { checkNovelty, registerPapers, searchLiterature } from './novelty.js';
import { bindExperiment, experimentBoard, experimentNotes, planExperiments, reopenExperiment, stepExperiment } from './experiment.js';
const NAMESPACE = 'mathmodel';
const DEFAULT_OPTIONS = {
    valueMatchDigits: 4,
    listLimit: 6,
    maxIssues: 200,
    untrackedMinDigits: 5,
    maxReviewRounds: 4,
    reviewPassScore: 80,
    ...RESEARCH_DEFAULTS,
};
function objectInput(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new RemoteError('mathmodel/invalid-args', 'input 必须是对象', { violations: ['input 必须是对象'] });
    }
    return value;
}
function remoteError(error) {
    if (error instanceof RemoteError)
        return error;
    if (error instanceof ToolArgsError) {
        return new RemoteError('mathmodel/invalid-args', error.message, { violations: error.violations });
    }
    if (error instanceof MathModelError) {
        return new RemoteError('mathmodel/failed', error.message, { code: error.code });
    }
    return new RemoteError('mathmodel/internal', error instanceof Error ? error.message : String(error), {});
}
let MathModelRemote = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _init_decorators;
    let _guide_decorators;
    let _record_decorators;
    let _check_decorators;
    let _translateWorkspace_decorators;
    let _glossary_decorators;
    let _library_decorators;
    let _workflowStart_decorators;
    let _workflowStatus_decorators;
    let _workflowApprove_decorators;
    let _reviewStatus_decorators;
    let _reviewRecord_decorators;
    let _translateContinue_decorators;
    let _reviewRun_decorators;
    let _figureReplan_decorators;
    let _retainPdfLibrary_decorators;
    let _retainPdfFile_decorators;
    let _retainPdfSideBySide_decorators;
    let _readText_decorators;
    let _writeText_decorators;
    let _createFile_decorators;
    let _deleteFile_decorators;
    let _renameFile_decorators;
    let _probe_decorators;
    let _settings_decorators;
    let _ideaBoard_decorators;
    let _generateIdeas_decorators;
    let _refineIdea_decorators;
    let _removeIdea_decorators;
    let _searchLiterature_decorators;
    let _registerPapers_decorators;
    let _checkNovelty_decorators;
    let _experimentBoard_decorators;
    let _planExperiments_decorators;
    let _bindExperiment_decorators;
    let _stepExperiment_decorators;
    let _experimentNotes_decorators;
    let _reopenExperiment_decorators;
    let _reviewFixTasks_decorators;
    return class MathModelRemote extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _init_decorators = [Remote];
            _guide_decorators = [Remote];
            _record_decorators = [Remote];
            _check_decorators = [Remote];
            _translateWorkspace_decorators = [Remote];
            _glossary_decorators = [Remote];
            _library_decorators = [Remote];
            _workflowStart_decorators = [Remote];
            _workflowStatus_decorators = [Remote];
            _workflowApprove_decorators = [Remote];
            _reviewStatus_decorators = [Remote];
            _reviewRecord_decorators = [Remote];
            _translateContinue_decorators = [Remote];
            _reviewRun_decorators = [Remote];
            _figureReplan_decorators = [Remote];
            _retainPdfLibrary_decorators = [Remote];
            _retainPdfFile_decorators = [Remote];
            _retainPdfSideBySide_decorators = [Remote];
            _readText_decorators = [Remote];
            _writeText_decorators = [Remote];
            _createFile_decorators = [Remote];
            _deleteFile_decorators = [Remote];
            _renameFile_decorators = [Remote];
            _probe_decorators = [Remote];
            _settings_decorators = [Remote];
            _ideaBoard_decorators = [Remote];
            _generateIdeas_decorators = [Remote];
            _refineIdea_decorators = [Remote];
            _removeIdea_decorators = [Remote];
            _searchLiterature_decorators = [Remote];
            _registerPapers_decorators = [Remote];
            _checkNovelty_decorators = [Remote];
            _experimentBoard_decorators = [Remote];
            _planExperiments_decorators = [Remote];
            _bindExperiment_decorators = [Remote];
            _stepExperiment_decorators = [Remote];
            _experimentNotes_decorators = [Remote];
            _reopenExperiment_decorators = [Remote];
            _reviewFixTasks_decorators = [Remote];
            __esDecorate(this, null, _init_decorators, { kind: "method", name: "init", static: false, private: false, access: { has: obj => "init" in obj, get: obj => obj.init }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _guide_decorators, { kind: "method", name: "guide", static: false, private: false, access: { has: obj => "guide" in obj, get: obj => obj.guide }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _record_decorators, { kind: "method", name: "record", static: false, private: false, access: { has: obj => "record" in obj, get: obj => obj.record }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _check_decorators, { kind: "method", name: "check", static: false, private: false, access: { has: obj => "check" in obj, get: obj => obj.check }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _translateWorkspace_decorators, { kind: "method", name: "translateWorkspace", static: false, private: false, access: { has: obj => "translateWorkspace" in obj, get: obj => obj.translateWorkspace }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _glossary_decorators, { kind: "method", name: "glossary", static: false, private: false, access: { has: obj => "glossary" in obj, get: obj => obj.glossary }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _library_decorators, { kind: "method", name: "library", static: false, private: false, access: { has: obj => "library" in obj, get: obj => obj.library }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _workflowStart_decorators, { kind: "method", name: "workflowStart", static: false, private: false, access: { has: obj => "workflowStart" in obj, get: obj => obj.workflowStart }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _workflowStatus_decorators, { kind: "method", name: "workflowStatus", static: false, private: false, access: { has: obj => "workflowStatus" in obj, get: obj => obj.workflowStatus }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _workflowApprove_decorators, { kind: "method", name: "workflowApprove", static: false, private: false, access: { has: obj => "workflowApprove" in obj, get: obj => obj.workflowApprove }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reviewStatus_decorators, { kind: "method", name: "reviewStatus", static: false, private: false, access: { has: obj => "reviewStatus" in obj, get: obj => obj.reviewStatus }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reviewRecord_decorators, { kind: "method", name: "reviewRecord", static: false, private: false, access: { has: obj => "reviewRecord" in obj, get: obj => obj.reviewRecord }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _translateContinue_decorators, { kind: "method", name: "translateContinue", static: false, private: false, access: { has: obj => "translateContinue" in obj, get: obj => obj.translateContinue }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reviewRun_decorators, { kind: "method", name: "reviewRun", static: false, private: false, access: { has: obj => "reviewRun" in obj, get: obj => obj.reviewRun }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _figureReplan_decorators, { kind: "method", name: "figureReplan", static: false, private: false, access: { has: obj => "figureReplan" in obj, get: obj => obj.figureReplan }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _retainPdfLibrary_decorators, { kind: "method", name: "retainPdfLibrary", static: false, private: false, access: { has: obj => "retainPdfLibrary" in obj, get: obj => obj.retainPdfLibrary }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _retainPdfFile_decorators, { kind: "method", name: "retainPdfFile", static: false, private: false, access: { has: obj => "retainPdfFile" in obj, get: obj => obj.retainPdfFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _retainPdfSideBySide_decorators, { kind: "method", name: "retainPdfSideBySide", static: false, private: false, access: { has: obj => "retainPdfSideBySide" in obj, get: obj => obj.retainPdfSideBySide }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _readText_decorators, { kind: "method", name: "readText", static: false, private: false, access: { has: obj => "readText" in obj, get: obj => obj.readText }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _writeText_decorators, { kind: "method", name: "writeText", static: false, private: false, access: { has: obj => "writeText" in obj, get: obj => obj.writeText }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _createFile_decorators, { kind: "method", name: "createFile", static: false, private: false, access: { has: obj => "createFile" in obj, get: obj => obj.createFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _deleteFile_decorators, { kind: "method", name: "deleteFile", static: false, private: false, access: { has: obj => "deleteFile" in obj, get: obj => obj.deleteFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _renameFile_decorators, { kind: "method", name: "renameFile", static: false, private: false, access: { has: obj => "renameFile" in obj, get: obj => obj.renameFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _probe_decorators, { kind: "method", name: "probe", static: false, private: false, access: { has: obj => "probe" in obj, get: obj => obj.probe }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _settings_decorators, { kind: "method", name: "settings", static: false, private: false, access: { has: obj => "settings" in obj, get: obj => obj.settings }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _ideaBoard_decorators, { kind: "method", name: "ideaBoard", static: false, private: false, access: { has: obj => "ideaBoard" in obj, get: obj => obj.ideaBoard }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _generateIdeas_decorators, { kind: "method", name: "generateIdeas", static: false, private: false, access: { has: obj => "generateIdeas" in obj, get: obj => obj.generateIdeas }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _refineIdea_decorators, { kind: "method", name: "refineIdea", static: false, private: false, access: { has: obj => "refineIdea" in obj, get: obj => obj.refineIdea }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _removeIdea_decorators, { kind: "method", name: "removeIdea", static: false, private: false, access: { has: obj => "removeIdea" in obj, get: obj => obj.removeIdea }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _searchLiterature_decorators, { kind: "method", name: "searchLiterature", static: false, private: false, access: { has: obj => "searchLiterature" in obj, get: obj => obj.searchLiterature }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _registerPapers_decorators, { kind: "method", name: "registerPapers", static: false, private: false, access: { has: obj => "registerPapers" in obj, get: obj => obj.registerPapers }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _checkNovelty_decorators, { kind: "method", name: "checkNovelty", static: false, private: false, access: { has: obj => "checkNovelty" in obj, get: obj => obj.checkNovelty }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _experimentBoard_decorators, { kind: "method", name: "experimentBoard", static: false, private: false, access: { has: obj => "experimentBoard" in obj, get: obj => obj.experimentBoard }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _planExperiments_decorators, { kind: "method", name: "planExperiments", static: false, private: false, access: { has: obj => "planExperiments" in obj, get: obj => obj.planExperiments }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _bindExperiment_decorators, { kind: "method", name: "bindExperiment", static: false, private: false, access: { has: obj => "bindExperiment" in obj, get: obj => obj.bindExperiment }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _stepExperiment_decorators, { kind: "method", name: "stepExperiment", static: false, private: false, access: { has: obj => "stepExperiment" in obj, get: obj => obj.stepExperiment }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _experimentNotes_decorators, { kind: "method", name: "experimentNotes", static: false, private: false, access: { has: obj => "experimentNotes" in obj, get: obj => obj.experimentNotes }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reopenExperiment_decorators, { kind: "method", name: "reopenExperiment", static: false, private: false, access: { has: obj => "reopenExperiment" in obj, get: obj => obj.reopenExperiment }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reviewFixTasks_decorators, { kind: "method", name: "reviewFixTasks", static: false, private: false, access: { has: obj => "reviewFixTasks" in obj, get: obj => obj.reviewFixTasks }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        config = __runInitializers(this, _instanceExtraInitializers);
        constructor(ctx, config) {
            super(ctx, NAMESPACE, { namespace: NAMESPACE });
            this.config = config;
        }
        authorize(signal) {
            signal.throwIfAborted();
            if (principalOf(this.ctx.invocation) !== undefined) {
                throw new RemoteError('mathmodel/owner-only', '只有本地所有者可以操作数模论文面板', {});
            }
        }
        async invoke(name, args, signal) {
            this.authorize(signal);
            try {
                return await this.config.tools[name].execute(args, { signal });
            }
            catch (error) {
                throw remoteError(error);
            }
        }
        async fileOperation(operation, signal) {
            this.authorize(signal);
            try {
                return await operation(signal);
            }
            catch (error) {
                throw remoteError(error);
            }
        }
        init(projectDir, input, signal) {
            return this.invoke('mma_init', { projectDir, ...objectInput(input) }, signal);
        }
        guide(topic, signal) {
            return this.invoke('mma_guide', { topic }, signal);
        }
        record(projectDir, entries, signal) {
            return this.invoke('mma_record', { projectDir, entries }, signal);
        }
        check(projectDir, scope, signal) {
            return this.invoke('mma_check', { projectDir, scope }, signal);
        }
        translateWorkspace(projectDir, input, signal) {
            return this.invoke('mma_translate', { projectDir, ...objectInput(input) }, signal);
        }
        glossary(projectDir, entries, signal) {
            return this.invoke('mma_glossary', { projectDir, entries }, signal);
        }
        library(projectDir, entries, signal) {
            return this.invoke('mma_library', { projectDir, entries }, signal);
        }
        workflowStart(projectDir, template, signal) {
            return this.invoke('mma_workflow', {
                projectDir,
                action: 'start',
                ...(template.length > 0 ? { template } : {}),
            }, signal);
        }
        workflowStatus(projectDir, signal) {
            return this.invoke('mma_workflow', { projectDir, action: 'status' }, signal);
        }
        workflowApprove(projectDir, step, decision, comment, signal) {
            return this.invoke('mma_workflow', {
                projectDir,
                action: 'approve',
                step,
                decision,
                ...(comment.length > 0 ? { comment } : {}),
            }, signal);
        }
        reviewStatus(projectDir, signal) {
            return this.invoke('mma_review', { projectDir, action: 'status' }, signal);
        }
        reviewRecord(projectDir, input, signal) {
            return this.invoke('mma_review', { projectDir, action: 'record', ...objectInput(input) }, signal);
        }
        translateContinue(projectDir, signal) {
            return this.fileOperation((current) => continueTranslation(this.ctx, projectDir, current), signal);
        }
        /** ensemble=0 表示用 profile 配置的默认路数；面板可在发起审稿时临时改档。 */
        reviewRun(projectDir, round, executor, ensemble, signal) {
            const base = this.config.options ?? DEFAULT_OPTIONS;
            const options = Number.isInteger(ensemble) && ensemble >= 1 ? { ...base, reviewEnsemble: Math.min(ensemble, 5) } : base;
            return this.fileOperation((current) => runReview(this.ctx, projectDir, round, executor, options, this.config.guidesDir, current), signal);
        }
        figureReplan(projectDir, path, instruction, signal) {
            return this.fileOperation((current) => replanFigure(this.ctx, projectDir, path, instruction, current), signal);
        }
        /**
         * RetainPDF 书库：列出所有已翻译的书（作业）与它们的译文 PDF。
         * 不依赖 RetainPDF 后端进程——产物就在盘上（见 src/retainpdf.ts）。
         * @param input - retainpdfDataDir 可覆盖数据目录；省略则按约定位置探测。
         */
        retainPdfLibrary(input, signal) {
            const options = objectInput(input);
            const dataDir = typeof options.retainpdfDataDir === 'string' ? options.retainpdfDataDir : undefined;
            return this.fileOperation((current) => listRetainPdfLibrary({ dataDir }, current), signal);
        }
        /** 读一份 RetainPDF 的译文或原文 PDF（字节由面板自己渲染，不走浏览器 HTTP）。 */
        retainPdfFile(input, signal) {
            const options = objectInput(input);
            const path = options.path;
            if (typeof path !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] });
            }
            const dataDir = typeof options.retainpdfDataDir === 'string' ? options.retainpdfDataDir : undefined;
            return this.fileOperation(async (current) => {
                const file = await readRetainPdfFile({ dataDir }, path, current);
                // 字节走 base64：Remote 的 JSON 线格式不传裸二进制。
                return { path: file.path, name: file.name, base64: Buffer.from(file.bytes).toString('base64') };
            }, signal);
        }
        /**
         * 让 RetainPDF 排一份左右对照 PDF 并读回原件（无水印那份）。
         * 盘上已有缓存就直接读，不碰后端；后端没跑返回 null，面板退回单栏译文。
         */
        retainPdfSideBySide(input, signal) {
            const options = objectInput(input);
            const jobId = options.jobId;
            if (typeof jobId !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'jobId 必须是字符串', { violations: ['jobId 必须是字符串'] });
            }
            const dataDir = typeof options.retainpdfDataDir === 'string' ? options.retainpdfDataDir : undefined;
            return this.fileOperation(async (current) => {
                const file = await ensureRetainPdfSideBySide({ dataDir }, jobId, current);
                if (file === null)
                    return null;
                return { path: file.path, base64: Buffer.from(file.bytes).toString('base64') };
            }, signal);
        }
        readText(projectDir, path, signal) {
            return this.fileOperation((current) => readWorkspaceText(projectDir, path, current), signal);
        }
        writeText(projectDir, path, content, signal) {
            return this.fileOperation((current) => writeWorkspaceText(projectDir, path, content, current), signal);
        }
        createFile(projectDir, path, content, signal) {
            return this.fileOperation((current) => createWorkspaceFile(projectDir, path, content, current), signal);
        }
        deleteFile(projectDir, path, signal) {
            return this.fileOperation((current) => deleteWorkspaceFile(projectDir, path, current), signal);
        }
        renameFile(projectDir, from, to, signal) {
            return this.fileOperation((current) => renameWorkspaceFile(projectDir, from, to, current), signal);
        }
        /** 初始化前就能调：探测工作区形态，面板据此把初始化变成一次确认。 */
        probe(projectDir, signal) {
            return this.fileOperation((current) => probeWorkspace(projectDir, current), signal);
        }
        /** 生效配置回读，面板不再硬编码达标线与各上限。 */
        settings(signal) {
            this.authorize(signal);
            return Promise.resolve({ options: { ...DEFAULT_OPTIONS, ...(this.config.options ?? {}) }, guidesDir: this.config.guidesDir ?? '' });
        }
        ideaBoard(projectDir, signal) {
            return this.fileOperation((current) => readIdeaBoard(projectDir, current), signal);
        }
        generateIdeas(projectDir, input, signal) {
            return this.fileOperation((current) => generateIdeas(this.ctx, projectDir, objectInput(input), this.research(current), current), signal);
        }
        refineIdea(projectDir, input, signal) {
            return this.fileOperation((current) => refineIdea(this.ctx, projectDir, objectInput(input), current), signal);
        }
        removeIdea(projectDir, name, signal) {
            return this.fileOperation((current) => removeIdea(projectDir, name, current), signal);
        }
        searchLiterature(projectDir, input, signal) {
            return this.fileOperation((current) => searchLiterature(projectDir, objectInput(input), this.research(current), current), signal);
        }
        registerPapers(projectDir, papers, signal) {
            return this.fileOperation((current) => registerPapers(projectDir, (Array.isArray(papers) ? papers : []), current), signal);
        }
        checkNovelty(projectDir, input, signal) {
            return this.fileOperation((current) => checkNovelty(this.ctx, projectDir, objectInput(input), this.research(current), current), signal);
        }
        experimentBoard(projectDir, signal) {
            return this.fileOperation((current) => experimentBoard(projectDir, this.config.options ?? DEFAULT_OPTIONS, current), signal);
        }
        planExperiments(projectDir, input, signal) {
            return this.fileOperation((current) => planExperiments(this.ctx, projectDir, objectInput(input), this.config.options ?? DEFAULT_OPTIONS, current), signal);
        }
        bindExperiment(projectDir, input, signal) {
            return this.fileOperation((current) => bindExperiment(projectDir, objectInput(input), current), signal);
        }
        stepExperiment(projectDir, input, signal) {
            return this.fileOperation((current) => stepExperiment(this.ctx, projectDir, objectInput(input), this.config.options ?? DEFAULT_OPTIONS, current), signal);
        }
        experimentNotes(projectDir, signal) {
            return this.fileOperation((current) => experimentNotes(this.ctx, projectDir, current), signal);
        }
        reopenExperiment(projectDir, signal) {
            return this.fileOperation((current) => reopenExperiment(projectDir, current), signal);
        }
        reviewFixTasks(projectDir, input, signal) {
            return this.fileOperation((current) => reviewFixTasks(this.ctx, projectDir, objectInput(input), current), signal);
        }
        /** 每次调用重新取配置，profile 里改了研究参数不用重启面板。 */
        research(signal) {
            signal.throwIfAborted();
            return researchOptions(this.config.options ?? DEFAULT_OPTIONS);
        }
    };
})();
export { MathModelRemote };
