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
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { ToolArgsError } from '@deepseek-ai/dsh-tools';
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { MathModelError } from '../errors.js';
import { readProject } from '../project.js';
import { probeWorkspace } from '../probe.js';
import { RESEARCH_DEFAULTS, researchOptions } from '../tools/shared.js';
import { createWorkspaceFile, deleteWorkspaceFile, readWorkspaceText, renameWorkspaceFile, writeWorkspaceText } from './files.js';
import { ensureRetainPdfSideBySide, listRetainPdfLibrary, readRetainPdfFile } from '../retainpdf.js';
import { readConfig, writeConfig } from '../paper/config.js';
import { FolderError, listFolder, resolvePaperFile } from '../paper/folder.js';
import { probePaddleToken } from '../paper/paddle.js';
import { deleteTask, listTasks, readResult, readTask, runPaperTranslation, taskIdFor } from '../paper/tasks.js';
import { addFolder, readLibrary, removeFolder } from '../paper/library.js';
import { continueTranslation } from './translate.js';
import { runReview, reviewFixTasks } from './review.js';
import { listFigureVersions, replanFigure, restoreFigureVersion } from './figure.js';
import { listExports, packageProject } from './package.js';
import { paperStats } from '../stats.js';
import { compileCheck } from './compile.js';
import { generateIdeas, readIdeaBoard, refineIdea, removeIdea, rankIdeas } from './ideation.js';
import { checkNovelty, registerPapers, searchLiterature } from './novelty.js';
import { citationCandidates, exportBib, writeupBrief } from './writeup.js';
import { bindExperiment, experimentBoard, experimentNotes, planExperiments, reopenExperiment, stepExperiment } from './experiment.js';
import { deleteIntake, IntakeError, listIntake, saveIntake } from '../intake/upload.js';
import { probeEnvironment } from '../intake/probe.js';
const NAMESPACE = 'mathmodel';
/** 正在跑的翻译任务（按 taskId）。防止连点两下把同一篇翻两遍。 */
const runningPapers = new Map();
/** 配置与任务数据落在用户主目录下（见 src/paper/config.ts 的 dataDir）。 */
function homeDir() {
    return process.env.USERPROFILE ?? process.env.HOME ?? homedir();
}
const DEFAULT_OPTIONS = {
    valueMatchDigits: 4,
    listLimit: 6,
    maxIssues: 200,
    untrackedMinDigits: 5,
    maxReviewRounds: 4,
    reviewPassScore: 80,
    contestPageLimit: 20,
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
/** 收件箱的拒绝原因要能被面板区分（格式不支持 / 太大 / 命名非法），所以带 code 出去。 */
function intakeRemoteError(error) {
    if (error instanceof IntakeError) {
        return new RemoteError('mathmodel/failed', error.message, { code: `INTAKE_${error.code.toUpperCase().replace(/-/g, '_')}` });
    }
    return remoteError(error);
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
    let _paperFolder_decorators;
    let _paperConfigRead_decorators;
    let _paperConfigWrite_decorators;
    let _paperConfigProbe_decorators;
    let _paperPdfFile_decorators;
    let _paperTasks_decorators;
    let _paperResult_decorators;
    let _paperDelete_decorators;
    let _paperTranslate_decorators;
    let _translationLibrary_decorators;
    let _translationLibraryAdd_decorators;
    let _translationLibraryRemove_decorators;
    let _readText_decorators;
    let _writeText_decorators;
    let _createFile_decorators;
    let _deleteFile_decorators;
    let _renameFile_decorators;
    let _intakeFiles_decorators;
    let _intakeUpload_decorators;
    let _intakeDelete_decorators;
    let _intakeProbe_decorators;
    let _compileCheck_decorators;
    let _probe_decorators;
    let _settings_decorators;
    let _ideaBoard_decorators;
    let _generateIdeas_decorators;
    let _refineIdea_decorators;
    let _removeIdea_decorators;
    let _searchLiterature_decorators;
    let _registerPapers_decorators;
    let _checkNovelty_decorators;
    let _citationCandidates_decorators;
    let _exportBib_decorators;
    let _writeupBrief_decorators;
    let _rankIdeas_decorators;
    let _experimentBoard_decorators;
    let _planExperiments_decorators;
    let _bindExperiment_decorators;
    let _stepExperiment_decorators;
    let _experimentNotes_decorators;
    let _reopenExperiment_decorators;
    let _reviewFixTasks_decorators;
    let _packageProject_decorators;
    let _exportsList_decorators;
    let _figureVersions_decorators;
    let _figureRestore_decorators;
    let _paperStats_decorators;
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
            _paperFolder_decorators = [Remote];
            _paperConfigRead_decorators = [Remote];
            _paperConfigWrite_decorators = [Remote];
            _paperConfigProbe_decorators = [Remote];
            _paperPdfFile_decorators = [Remote];
            _paperTasks_decorators = [Remote];
            _paperResult_decorators = [Remote];
            _paperDelete_decorators = [Remote];
            _paperTranslate_decorators = [Remote];
            _translationLibrary_decorators = [Remote];
            _translationLibraryAdd_decorators = [Remote];
            _translationLibraryRemove_decorators = [Remote];
            _readText_decorators = [Remote];
            _writeText_decorators = [Remote];
            _createFile_decorators = [Remote];
            _deleteFile_decorators = [Remote];
            _renameFile_decorators = [Remote];
            _intakeFiles_decorators = [Remote];
            _intakeUpload_decorators = [Remote];
            _intakeDelete_decorators = [Remote];
            _intakeProbe_decorators = [Remote];
            _compileCheck_decorators = [Remote];
            _probe_decorators = [Remote];
            _settings_decorators = [Remote];
            _ideaBoard_decorators = [Remote];
            _generateIdeas_decorators = [Remote];
            _refineIdea_decorators = [Remote];
            _removeIdea_decorators = [Remote];
            _searchLiterature_decorators = [Remote];
            _registerPapers_decorators = [Remote];
            _checkNovelty_decorators = [Remote];
            _citationCandidates_decorators = [Remote];
            _exportBib_decorators = [Remote];
            _writeupBrief_decorators = [Remote];
            _rankIdeas_decorators = [Remote];
            _experimentBoard_decorators = [Remote];
            _planExperiments_decorators = [Remote];
            _bindExperiment_decorators = [Remote];
            _stepExperiment_decorators = [Remote];
            _experimentNotes_decorators = [Remote];
            _reopenExperiment_decorators = [Remote];
            _reviewFixTasks_decorators = [Remote];
            _packageProject_decorators = [Remote];
            _exportsList_decorators = [Remote];
            _figureVersions_decorators = [Remote];
            _figureRestore_decorators = [Remote];
            _paperStats_decorators = [Remote];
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
            __esDecorate(this, null, _paperFolder_decorators, { kind: "method", name: "paperFolder", static: false, private: false, access: { has: obj => "paperFolder" in obj, get: obj => obj.paperFolder }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperConfigRead_decorators, { kind: "method", name: "paperConfigRead", static: false, private: false, access: { has: obj => "paperConfigRead" in obj, get: obj => obj.paperConfigRead }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperConfigWrite_decorators, { kind: "method", name: "paperConfigWrite", static: false, private: false, access: { has: obj => "paperConfigWrite" in obj, get: obj => obj.paperConfigWrite }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperConfigProbe_decorators, { kind: "method", name: "paperConfigProbe", static: false, private: false, access: { has: obj => "paperConfigProbe" in obj, get: obj => obj.paperConfigProbe }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperPdfFile_decorators, { kind: "method", name: "paperPdfFile", static: false, private: false, access: { has: obj => "paperPdfFile" in obj, get: obj => obj.paperPdfFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperTasks_decorators, { kind: "method", name: "paperTasks", static: false, private: false, access: { has: obj => "paperTasks" in obj, get: obj => obj.paperTasks }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperResult_decorators, { kind: "method", name: "paperResult", static: false, private: false, access: { has: obj => "paperResult" in obj, get: obj => obj.paperResult }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperDelete_decorators, { kind: "method", name: "paperDelete", static: false, private: false, access: { has: obj => "paperDelete" in obj, get: obj => obj.paperDelete }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperTranslate_decorators, { kind: "method", name: "paperTranslate", static: false, private: false, access: { has: obj => "paperTranslate" in obj, get: obj => obj.paperTranslate }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _translationLibrary_decorators, { kind: "method", name: "translationLibrary", static: false, private: false, access: { has: obj => "translationLibrary" in obj, get: obj => obj.translationLibrary }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _translationLibraryAdd_decorators, { kind: "method", name: "translationLibraryAdd", static: false, private: false, access: { has: obj => "translationLibraryAdd" in obj, get: obj => obj.translationLibraryAdd }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _translationLibraryRemove_decorators, { kind: "method", name: "translationLibraryRemove", static: false, private: false, access: { has: obj => "translationLibraryRemove" in obj, get: obj => obj.translationLibraryRemove }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _readText_decorators, { kind: "method", name: "readText", static: false, private: false, access: { has: obj => "readText" in obj, get: obj => obj.readText }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _writeText_decorators, { kind: "method", name: "writeText", static: false, private: false, access: { has: obj => "writeText" in obj, get: obj => obj.writeText }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _createFile_decorators, { kind: "method", name: "createFile", static: false, private: false, access: { has: obj => "createFile" in obj, get: obj => obj.createFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _deleteFile_decorators, { kind: "method", name: "deleteFile", static: false, private: false, access: { has: obj => "deleteFile" in obj, get: obj => obj.deleteFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _renameFile_decorators, { kind: "method", name: "renameFile", static: false, private: false, access: { has: obj => "renameFile" in obj, get: obj => obj.renameFile }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _intakeFiles_decorators, { kind: "method", name: "intakeFiles", static: false, private: false, access: { has: obj => "intakeFiles" in obj, get: obj => obj.intakeFiles }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _intakeUpload_decorators, { kind: "method", name: "intakeUpload", static: false, private: false, access: { has: obj => "intakeUpload" in obj, get: obj => obj.intakeUpload }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _intakeDelete_decorators, { kind: "method", name: "intakeDelete", static: false, private: false, access: { has: obj => "intakeDelete" in obj, get: obj => obj.intakeDelete }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _intakeProbe_decorators, { kind: "method", name: "intakeProbe", static: false, private: false, access: { has: obj => "intakeProbe" in obj, get: obj => obj.intakeProbe }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _compileCheck_decorators, { kind: "method", name: "compileCheck", static: false, private: false, access: { has: obj => "compileCheck" in obj, get: obj => obj.compileCheck }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _probe_decorators, { kind: "method", name: "probe", static: false, private: false, access: { has: obj => "probe" in obj, get: obj => obj.probe }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _settings_decorators, { kind: "method", name: "settings", static: false, private: false, access: { has: obj => "settings" in obj, get: obj => obj.settings }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _ideaBoard_decorators, { kind: "method", name: "ideaBoard", static: false, private: false, access: { has: obj => "ideaBoard" in obj, get: obj => obj.ideaBoard }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _generateIdeas_decorators, { kind: "method", name: "generateIdeas", static: false, private: false, access: { has: obj => "generateIdeas" in obj, get: obj => obj.generateIdeas }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _refineIdea_decorators, { kind: "method", name: "refineIdea", static: false, private: false, access: { has: obj => "refineIdea" in obj, get: obj => obj.refineIdea }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _removeIdea_decorators, { kind: "method", name: "removeIdea", static: false, private: false, access: { has: obj => "removeIdea" in obj, get: obj => obj.removeIdea }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _searchLiterature_decorators, { kind: "method", name: "searchLiterature", static: false, private: false, access: { has: obj => "searchLiterature" in obj, get: obj => obj.searchLiterature }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _registerPapers_decorators, { kind: "method", name: "registerPapers", static: false, private: false, access: { has: obj => "registerPapers" in obj, get: obj => obj.registerPapers }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _checkNovelty_decorators, { kind: "method", name: "checkNovelty", static: false, private: false, access: { has: obj => "checkNovelty" in obj, get: obj => obj.checkNovelty }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _citationCandidates_decorators, { kind: "method", name: "citationCandidates", static: false, private: false, access: { has: obj => "citationCandidates" in obj, get: obj => obj.citationCandidates }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _exportBib_decorators, { kind: "method", name: "exportBib", static: false, private: false, access: { has: obj => "exportBib" in obj, get: obj => obj.exportBib }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _writeupBrief_decorators, { kind: "method", name: "writeupBrief", static: false, private: false, access: { has: obj => "writeupBrief" in obj, get: obj => obj.writeupBrief }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _rankIdeas_decorators, { kind: "method", name: "rankIdeas", static: false, private: false, access: { has: obj => "rankIdeas" in obj, get: obj => obj.rankIdeas }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _experimentBoard_decorators, { kind: "method", name: "experimentBoard", static: false, private: false, access: { has: obj => "experimentBoard" in obj, get: obj => obj.experimentBoard }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _planExperiments_decorators, { kind: "method", name: "planExperiments", static: false, private: false, access: { has: obj => "planExperiments" in obj, get: obj => obj.planExperiments }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _bindExperiment_decorators, { kind: "method", name: "bindExperiment", static: false, private: false, access: { has: obj => "bindExperiment" in obj, get: obj => obj.bindExperiment }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _stepExperiment_decorators, { kind: "method", name: "stepExperiment", static: false, private: false, access: { has: obj => "stepExperiment" in obj, get: obj => obj.stepExperiment }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _experimentNotes_decorators, { kind: "method", name: "experimentNotes", static: false, private: false, access: { has: obj => "experimentNotes" in obj, get: obj => obj.experimentNotes }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reopenExperiment_decorators, { kind: "method", name: "reopenExperiment", static: false, private: false, access: { has: obj => "reopenExperiment" in obj, get: obj => obj.reopenExperiment }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reviewFixTasks_decorators, { kind: "method", name: "reviewFixTasks", static: false, private: false, access: { has: obj => "reviewFixTasks" in obj, get: obj => obj.reviewFixTasks }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _packageProject_decorators, { kind: "method", name: "packageProject", static: false, private: false, access: { has: obj => "packageProject" in obj, get: obj => obj.packageProject }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _exportsList_decorators, { kind: "method", name: "exportsList", static: false, private: false, access: { has: obj => "exportsList" in obj, get: obj => obj.exportsList }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _figureVersions_decorators, { kind: "method", name: "figureVersions", static: false, private: false, access: { has: obj => "figureVersions" in obj, get: obj => obj.figureVersions }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _figureRestore_decorators, { kind: "method", name: "figureRestore", static: false, private: false, access: { has: obj => "figureRestore" in obj, get: obj => obj.figureRestore }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _paperStats_decorators, { kind: "method", name: "paperStats", static: false, private: false, access: { has: obj => "paperStats" in obj, get: obj => obj.paperStats }, metadata: _metadata }, null, _instanceExtraInitializers);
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
        /**
         * 「本机文章」：列出一个文件夹里的 PDF。
         * 与 RetainPDF 译文库完全独立——那边读它自己的数据目录，这边读用户选的任意文件夹。
         */
        paperFolder(input, signal) {
            const options = objectInput(input);
            const path = options.path;
            if (typeof path !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                signal.throwIfAborted();
                try {
                    return await listFolder(path);
                }
                catch (error) {
                    if (error instanceof FolderError) {
                        // 把 code 带出去：面板要区分「不存在 / 没权限 / 不是文件夹」给不同提示。
                        throw new RemoteError('mathmodel/failed', error.message, { code: `FOLDER_${error.code.toUpperCase().replace(/-/g, '_')}` });
                    }
                    throw error;
                }
            }, signal);
        }
        /** 读翻译配置（含 token 是否已填，但**不回传 token 明文**给面板以外的调用方）。 */
        paperConfigRead(input, signal) {
            void input;
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                const config = await readConfig();
                // token 只回一个「填了没有」的布尔：面板不需要看到它，避免日志/截图里泄漏。
                const { paddleToken, ...rest } = config;
                return { ...rest, paddleTokenSet: paddleToken.trim().length > 0 };
            }, signal);
        }
        /** 写翻译配置。只覆盖传进来的字段，没传的保持原值。 */
        paperConfigWrite(input, signal) {
            const options = objectInput(input);
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                const existing = await readConfig();
                const next = { ...existing };
                const strings = [
                    'paddleBaseUrl', 'paddleModel', 'provider', 'model', 'reasoningEffort',
                    'glossary', 'instructions', 'lastFolder',
                ];
                for (const key of strings) {
                    const value = options[key];
                    if (typeof value === 'string')
                        next[key] = value;
                }
                // token 用 null 表示「不要动」，空串表示「清掉」。
                if (typeof options.paddleToken === 'string')
                    next.paddleToken = options.paddleToken;
                if (options.targetLanguage === 'zh' || options.targetLanguage === 'en')
                    next.targetLanguage = options.targetLanguage;
                if (typeof options.blockBatchSize === 'number')
                    next.blockBatchSize = options.blockBatchSize;
                if (typeof options.translateConcurrency === 'number')
                    next.translateConcurrency = options.translateConcurrency;
                // 文件夹清单整表替换：增删由面板在当前清单上算好再传，writeConfig 里统一规范（去重/截断）。
                if (Array.isArray(options.folders)) {
                    next.folders = options.folders.filter((row) => typeof row === 'string' && row.trim().length > 0);
                }
                const saved = await writeConfig(next);
                const { paddleToken, ...rest } = saved;
                return { ...rest, paddleTokenSet: paddleToken.trim().length > 0 };
            }, signal);
        }
        /** 试一下 Paddle token 能不能用。设置页的「测试连接」。 */
        paperConfigProbe(input, signal) {
            const options = objectInput(input);
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                const config = await readConfig();
                const token = typeof options.paddleToken === 'string' && options.paddleToken.length > 0
                    ? options.paddleToken
                    : config.paddleToken;
                const baseUrl = typeof options.paddleBaseUrl === 'string' && options.paddleBaseUrl.length > 0
                    ? options.paddleBaseUrl
                    : config.paddleBaseUrl;
                return await probePaddleToken({ baseUrl, token, signal: current });
            }, signal);
        }
        /**
         * 读一篇待翻译/正在看的 PDF 的字节（面板预览用）。
         *
         * 不复用 workspaceFiles：那是按工作区作用域读盘的，而用户选的文件夹通常在工作区之外。
         * 这里自己校验路径（必须是存在的 .pdf），把字节以 base64 走线。
         */
        paperPdfFile(input, signal) {
            const options = objectInput(input);
            const path = options.path;
            if (typeof path !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                const file = await resolvePaperFile(path);
                const data = await readFile(file.path);
                return { name: file.name, base64: Buffer.from(data).toString('base64') };
            }, signal);
        }
        /** 现有翻译任务列表（最新在前）。 */
        paperTasks(input, signal) {
            void input;
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                return { tasks: await listTasks(homeDir(), process.env) };
            }, signal);
        }
        /** 读一条任务的译文结果。 */
        paperResult(input, signal) {
            const options = objectInput(input);
            const id = options.id;
            if (typeof id !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'id 必须是字符串', { violations: ['id 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                return await readResult(homeDir(), process.env, id);
            }, signal);
        }
        /** 删一条任务记录（不动源 PDF）。 */
        paperDelete(input, signal) {
            const options = objectInput(input);
            const id = options.id;
            if (typeof id !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'id 必须是字符串', { violations: ['id 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                return { deleted: await deleteTask(homeDir(), process.env, id) };
            }, signal);
        }
        /**
         * 发起翻译。**立刻返回任务记录，翻译在后台跑**。
         *
         * 为什么不在这个调用里同步等到翻完：一篇 20 页的论文 OCR 加翻译要好几分钟，
         * 而 Remote 调用在这期间既没有进度也不返回——面板只能干等，用户不知道是否卡住，
         * 更不知道能不能关掉面板。改成「立刻返回 + 状态落盘」，面板用 paperTasks 轮询进度，
         * 关掉面板翻译照样继续。
         *
         * 并发保护：同一个文件同时只允许一条任务在跑，避免连点两下白烧两遍 token。
         */
        paperTranslate(input, signal) {
            const options = objectInput(input);
            const path = options.path;
            if (typeof path !== 'string' || path.trim().length === 0) {
                throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                // 先确认文件本身没问题，避免把错误拖到 OCR 才暴露。
                const file = await resolvePaperFile(path);
                const id = taskIdFor(file.path, file.bytes, file.modifiedAt);
                const running = runningPapers.get(id);
                if (running !== undefined)
                    return running;
                const promise = (async () => {
                    try {
                        return await runPaperTranslation({
                            ctx: this.ctx,
                            path: file.path,
                            currentModel: () => {
                                const service = this.ctx.get('agentDefaultModel');
                                return service?.currentSelection?.();
                            },
                        });
                    }
                    finally {
                        runningPapers.delete(id);
                    }
                })();
                runningPapers.set(id, promise);
                // 立刻给一条「排队中」的记录，面板马上就能显示进度条。
                const initial = await readTask(homeDir(), process.env, id);
                return initial ?? { id, path: file.path, name: file.name, bytes: file.bytes, stage: 'pending', progress: 0, detail: '排队中', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), targetLanguage: 'zh' };
            }, signal);
        }
        /**
         * 译文库的「文件夹」来源：已添加目录 + 扫出来的 PDF。
         *
         * 译文库原先只读 RetainPDF 一处产物；用别的工具翻好的 PDF 往往躺在任意目录里，
         * 这条端点让那些成品也能进同一个库。单个目录扫不动只记进 problems，不影响其它来源。
         */
        translationLibrary(input, signal) {
            void input;
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                try {
                    return await readLibrary(homeDir(), process.env);
                }
                catch (error) {
                    throw intakeRemoteError(error);
                }
            }, signal);
        }
        /** 把一个目录加进译文库（幂等）。校验完顺手把整份清单回给面板，省一次往返。 */
        translationLibraryAdd(input, signal) {
            const options = objectInput(input);
            const folder = options.path;
            if (typeof folder !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                try {
                    await addFolder(folder, homeDir(), process.env);
                    return await readLibrary(homeDir(), process.env);
                }
                catch (error) {
                    throw intakeRemoteError(error);
                }
            }, signal);
        }
        translationLibraryRemove(input, signal) {
            const options = objectInput(input);
            const folder = options.path;
            if (typeof folder !== 'string') {
                throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                await removeFolder(folder, homeDir(), process.env);
                return await readLibrary(homeDir(), process.env);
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
        /**
         * 赛题/数据收件箱：列出 projects 里的 problems/ 与 data/。
         * 只读，未初始化或目录不存在都返回空列表，不抛错。
         */
        intakeFiles(projectDir, signal) {
            return this.fileOperation((current) => listIntake(projectDir, current), signal);
        }
        /** 上传一个赛题或数据文件。字节以 base64 走线，落盘后回传相对路径。 */
        intakeUpload(projectDir, input, signal) {
            const options = objectInput(input);
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                try {
                    return await saveIntake(projectDir, { kind: options.kind, name: options.name, base64: options.base64 }, current);
                }
                catch (error) {
                    throw intakeRemoteError(error);
                }
            }, signal);
        }
        /** 删收件箱里的文件（进 .mma/trash，可恢复）；problems/ 与 data/ 之外一律拒。 */
        intakeDelete(projectDir, path, signal) {
            if (typeof path !== 'string' || path.trim().length === 0) {
                throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] });
            }
            return this.fileOperation(async (current) => {
                current.throwIfAborted();
                try {
                    return await deleteIntake(projectDir, path, current);
                }
                catch (error) {
                    throw intakeRemoteError(error);
                }
            }, signal);
        }
        /** 本机工具链自检：xelatex / typst / pandoc / python / pandas / matplotlib。 */
        intakeProbe(projectDir, signal) {
            return this.fileOperation((current) => probeEnvironment(this.ctx, projectDir, current), signal);
        }
        /** 编译论文主文件并解析报错；编译器缺失返回 compiler=null，不抛内部错误。 */
        compileCheck(projectDir, signal) {
            return this.fileOperation((current) => compileCheck(this.ctx, projectDir, current), signal);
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
        /** 写作期引用候选：按检索词取文献并全部入库，键可直接引用；报告落 reports/CITATION_CANDIDATES.md。 */
        citationCandidates(projectDir, input, signal) {
            return this.fileOperation((current) => citationCandidates(projectDir, objectInput(input), this.research(current), current), signal);
        }
        /** 把文献库导出成论文主文件同目录的 references.bib。 */
        exportBib(projectDir, signal) {
            return this.fileOperation((current) => exportBib(projectDir, current), signal);
        }
        /** 写作素材包：想法、新颖性结论、登记数值、图表、实验报告节选、文献库汇总成一页。 */
        writeupBrief(projectDir, signal) {
            return this.fileOperation((current) => writeupBrief(projectDir, current), signal);
        }
        /** 想法对擂：未撞车的候选两两对战，胜率写回档案并重渲染 IDEA_REPORT。 */
        rankIdeas(projectDir, input, signal) {
            return this.fileOperation((current) => rankIdeas(this.ctx, projectDir, objectInput(input), current), signal);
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
        // ── 0.23.0：交稿打包 / 项目备份 / 图表历史版本 / 篇幅统计 ─────────────────
        /** 打包参赛材料或备份整个项目，产物落 exports/，面板文件树可见。 */
        packageProject(projectDir, mode, signal) {
            if (mode !== 'submission' && mode !== 'backup') {
                return Promise.reject(new RemoteError('mathmodel/invalid-args', 'mode 必须是 submission 或 backup', { violations: ['mode 必须是 submission 或 backup'] }));
            }
            return this.fileOperation((current) => packageProject(projectDir, mode, current), signal);
        }
        /** exports/ 里已有的压缩包，新到旧。 */
        exportsList(projectDir, signal) {
            return this.fileOperation((current) => listExports(projectDir, current), signal);
        }
        /** 某张图的历史备份列表（「换画法」留下的原图原代码）。 */
        figureVersions(projectDir, path, signal) {
            return this.fileOperation((current) => listFigureVersions(projectDir, path, current), signal);
        }
        /** 恢复图表到某个历史版本；当前状态先再备份一份，恢复可反悔。 */
        figureRestore(projectDir, path, version, signal) {
            return this.fileOperation((current) => restoreFigureVersion(projectDir, path, version, current), signal);
        }
        /** 论文篇幅：源文件字数 + 编译产物页数 + 竞赛页数上限提醒。 */
        paperStats(projectDir, signal) {
            const limit = (this.config.options ?? DEFAULT_OPTIONS).contestPageLimit ?? 20;
            return this.fileOperation(async (current) => {
                const project = await readProject(projectDir, current);
                return paperStats(projectDir, project, limit, current);
            }, signal);
        }
    };
})();
export { MathModelRemote };
