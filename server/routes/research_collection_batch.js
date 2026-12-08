'use strict';

// Nhận danh sách Mã BN và lấy tuần tự từng người bệnh trong cùng một background task.
// Route này chỉ xử lý request có body.patientCodes; request 1 mã/collect-auto thông thường
// được chuyển tiếp cho research_collection_async.js hiện hữu.

const router = require('express').Router();
const path = require('path');

const collection = require('../research/collection');
const { getRuntimePaths } = require('../services/session');
const { enqueueHeavy, isCancelRequested } = require('../services/task_queue');
const { patientCode } = require('../research/table_io');
const { firstNonEmpty } = require('../research/encounter_context');
const {
  ARCHIVE_ID,
  archiveDir,
  archiveRunsDir,
  archiveSourcePath,
  cohortPath,
  nowIso,
  runsDir,
  todayDateInput,
} = require('../research/store_paths');
const {
  readArchive,
  readStudy,
  resolveArchiveRunIdForAction,
  resolveRunId,
  updateArchive,
  updateStudy,
} = require('../research/run_registry');
const { readResearchHchanhSourceRows, researchHchanhMeta } = require('../research/research_source');
const { researchHeadlessFromBody, fetchHchanhForResearchRun } = require('../research/hchanh_fetch');
const { runXnCdhaSubsetForCollection, scheduleNormalizeAfterCollection, syncCollectionLedger } = require('../research/collection_runtime');
const { appendResearchRunLog } = require('../research/case_trace');
const { readJsonSafe } = require('../utils/file');
const { beginResearchTask, updateResearchTask, finishResearchTask } = require('../research/progress_snapshot');
const { RESEARCH_SCOPE_LOCKS, researchScopeKey, researchResponseShouldRedact } = require('../research/research_http');
const { validateAdminFetch, selectAdminFetchCases, planAdminFetchCases, readAdminSources } = require('../research/admin_reconciliation');
const {buildPipelineInfo}=require('../research/pipeline_info');
const {getFeature}=require('../services/feature_registry');

const MAX_BATCH_PATIENTS = 200;
const PATIENT_CODE_RE = /^[A-Za-z0-9._-]{1,64}$/;

function scopeFromRequest(req, studyIdParam = '', adminOnly = false) {
  if (!studyIdParam) {
    const archive = readArchive();
    const runId = resolveArchiveRunIdForAction(req.body?.runId || req.query?.runId || 'latest');
    if (!runId) return { error: 'Kho gốc chưa có run. Chạy Bước 1 — Quét danh sách trước.' };
    const runDir = path.join(archiveRunsDir(), runId);
    const fromDate = String((adminOnly ? '' : req.body?.fromDate) || archive.scan_from_date || '').trim();
    const toDate = String((adminOnly ? '' : req.body?.toDate) || archive.scan_to_date || todayDateInput()).trim();
    const src = readResearchHchanhSourceRows(runDir, archiveSourcePath(), {
      sourceRunId: runId,
      dateDefaults: { from_date: fromDate, to_date: toDate },
    });
    return {
      isArchive: true,
      scope: ARCHIVE_ID,
      runId,
      runDir,
      fromDate: src.date_context?.from_date || fromDate,
      toDate: src.date_context?.to_date || toDate,
      sourceRows: src.rows || [],
      study: null,
    };
  }

  const study = readStudy(studyIdParam);
  if (!study) return { error: 'Không tìm thấy nghiên cứu.', status: 404 };
  const runId = resolveRunId(study.id, 'latest');
  if (!runId) return { error: 'Nghiên cứu chưa có run.' };
  const runDir = path.join(runsDir(study.id), runId);
  const fromDate = String(req.body?.fromDate || '').trim();
  const toDate = String(req.body?.toDate || todayDateInput()).trim();
  const src = readResearchHchanhSourceRows(runDir, cohortPath(study.id), { sourceRunId: runId });
  return {
    isArchive: false,
    scope: study.id,
    runId,
    runDir,
    fromDate: src.date_context?.from_date || fromDate,
    toDate: src.date_context?.to_date || toDate,
    sourceRows: src.rows || [],
    study,
  };
}

function patientCodesFrom(req) {
  const raw = req.body?.patientCodes;
  if (raw === undefined || raw === null) return null;
  const values = Array.isArray(raw) ? raw : String(raw).split(/[\s,;]+/);
  const seen = new Set();
  const codes = [];
  for (const value of values) {
    const code = String(value || '').trim();
    if (!code || seen.has(code)) continue;
    if (!PATIENT_CODE_RE.test(code)) {
      const err = new Error('Danh sách có Mã BN không hợp lệ. Chỉ dùng chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.');
      err.status = 400;
      throw err;
    }
    seen.add(code);
    codes.push(code);
    if (codes.length > MAX_BATCH_PATIENTS) {
      const err = new Error(`Mỗi lần chỉ lấy tối đa ${MAX_BATCH_PATIENTS} Mã BN.`);
      err.status = 400;
      throw err;
    }
  }
  if (!codes.length) {
    const err = new Error('Chưa có Mã BN để lấy dữ liệu.');
    err.status = 400;
    throw err;
  }
  return codes;
}

// Lỗi của một ca trong lô. Các bước lấy dữ liệu không ném lỗi mà trả kết quả có lỗi: phần hành
// chánh xem trạng thái từng lượt trong file tiến độ; XN/CĐHA chạy chung một tiến trình cho cả lô
// nên nếu tiến trình đó dừng vì lỗi (vd. TimeoutException) thì mọi ca đều thiếu XN/CĐHA.
function caseErrorsForBatch({ rows = [], hcProgress = {}, results = {}, runId = '', metaOf = researchHchanhMeta }) {
  const errors = [];
  if (results.hchanh) {
    const bad = rows.map(row => hcProgress[metaOf(row, runId).source_key]).filter(entry => entry && entry.status === 'error');
    if (bad.length) errors.push(`Hồ sơ/y lệnh: ${String(bad[0].error || 'lỗi').split('\n')[0].slice(0, 160)}`);
  }
  if (results.xn_cdha?.error) errors.push(`XN/CĐHA: ${String(results.xn_cdha.error).split('\n')[0].slice(0, 200)}`);
  return errors;
}

async function runDirectPatientNoFinalize(ctx, sc, rows, requestedParts, headless, onStep = () => {}) {
  const wanted = requestedParts.length ? requestedParts : collection.PART_KEYS;
  const hchanhFiles = wanted.filter(p => ['profile', 'discharge', 'surgery', 'order_history', 'billing', 'consult'].includes(p));
  const xnCdhaParts = wanted.filter(p => ['xn', 'cdha'].includes(p));
  const results = {};

  if (isCancelRequested(ctx.sid)) return { cancelled: true, results };

  if (hchanhFiles.length) {
    onStep('đang lấy hồ sơ nền, ra viện, phẫu thuật, y lệnh');
    const forceKeys = new Set(rows.map(r => String(firstNonEmpty(r, ['Research key', 'research_key', 'source_key']) || '').trim()).filter(Boolean));
    results.hchanh = await fetchHchanhForResearchRun(ctx, sc.runDir, {
      sourceRows: rows,
      sourceRunId: sc.runId,
      files: hchanhFiles,
      headless,
      force: true,
      forceKeys,
      fallbackDateFrom: sc.fromDate,
      fallbackDateTo: sc.toDate,
      mode: 'hchanh_auto',
      refreshProvisional: true,
    });
  }

  if (isCancelRequested(ctx.sid) || results.hchanh?.cancelled) return { cancelled: true, results };

  if (xnCdhaParts.length) {
    onStep('đang lấy XN và CĐHA');
    const subset = rows.map(r => ({ ...r, refetch_parts: xnCdhaParts.join(';') }));
    results.xn_cdha = await runXnCdhaSubsetForCollection(ctx, {
      runDir: sc.runDir,
      runId: sc.runId,
      scope: sc.scope,
      isArchive: sc.isArchive,
      rows: subset,
      fromDate: sc.fromDate,
      toDate: sc.toDate,
      headless,
    });
  }

  if (isCancelRequested(ctx.sid) || results.xn_cdha?.stopped) return { cancelled: true, results };
  return { cancelled: false, results };
}

async function handleBatch(req, res, studyIdParam = '', adminOnly = false) {
  const ctx = getRuntimePaths(req);
  let lockKey = '';
  let lockToken = null;

  try {
    let admin = null;
    if (adminOnly) {
      if (researchResponseShouldRedact(req)) return res.status(403).json({status:'error',message:'Cần quyền truy cập nghiên cứu có định danh.'});
      if(getFeature('research.dataset')?.enabled!==true) return res.status(409).json({status:'skipped',code:'FEATURE_DISABLED',message:'Chức năng đối chiếu dữ liệu nghiên cứu đang tắt.'});
      admin = validateAdminFetch(req.body);
      if(!/^[a-f0-9]{64}$/.test(String(req.body?.sourceVersion||''))) return res.status(400).json({status:'error',message:'Thiếu phiên bản nguồn. Hãy đối chiếu lại.'});
      if (!req.body?.runId || req.body.runId !== resolveArchiveRunIdForAction('latest')) return res.status(409).json({status:'error',message:'Run đã đổi. Hãy đối chiếu lại.'});
      if ([...RESEARCH_SCOPE_LOCKS.keys()].some(k=>k==='archive'||k.startsWith('archive:'))) return res.status(409).json({status:'error',message:'Kho đang chạy. Chờ tác vụ và chuẩn hóa kết thúc.'});
    }
    const patientCodes = admin ? admin.codes : patientCodesFrom(req);
    if (patientCodes === null) return false;
    // Chế độ cầu nối (VPS): chưa nối tab EMR ở bệnh viện thì báo ngay, không chạy worker để rồi lỗi từng ca.
    const bridgeBlocker = require('../services/emr_bridge').collectionBlocker();
    if (bridgeBlocker) { res.status(409).json({ status: 'error', code: 'EMR_BRIDGE_OFFLINE', message: bridgeBlocker }); return true; }

    const sc = scopeFromRequest(req, studyIdParam, adminOnly);
    if (sc.error) {
      res.status(sc.status || 400).json({ status: 'error', message: sc.error });
      return true;
    }
    if (!sc.sourceRows.length) {
      res.status(400).json({ status: 'error', message: 'Chưa có danh sách lượt điều trị (research_source.csv). Hãy quét danh sách trước.' });
      return true;
    }

    const rowsByCode = new Map();
    for (const row of sc.sourceRows) {
      const code = String(patientCode(row) || '').trim();
      if (!code) continue;
      if (!rowsByCode.has(code)) rowsByCode.set(code, []);
      rowsByCode.get(code).push(row);
    }

    if (admin) {
      const info=buildPipelineInfo(archiveDir(),sc.runDir);
      if (!info.exists || info.normalize?.status!=='complete' || info.normalize?.qa?.blocking>0 || info.normalize?.schema_outdated || info.fetch?.pending_normalize) return res.status(409).json({status:'error',message:'Kho chưa có bản chuẩn hóa hiện hành, toàn vẹn. Hãy chuẩn hóa trước.'});
    }
    const adminSource=admin?readAdminSources(sc.runDir,new Set(admin.codes)):null;
    if(admin&&adminSource.source_version!==req.body.sourceVersion)return res.status(409).json({status:'error',message:'Nguồn đã đổi. Hãy đối chiếu lại trước khi lấy bổ sung.'});
    const plan=admin?.allMissing?planAdminFetchCases(admin.targets,adminSource.encounters,sc.sourceRows,sc.runId,{parts:admin.parts,surgeries:adminSource.surgeries,progress:readJsonSafe(path.join(sc.runDir,'hchanh_auto_progress.json'),{})||{}}):null;
    const cases = plan?plan.cases:admin ? selectAdminFetchCases(admin.targets,adminSource.encounters,sc.sourceRows,sc.runId) : [];
    let missingCount = plan?.rejected.length||0;
    for (const code of admin ? [] : patientCodes) {
      const rows = rowsByCode.get(code) || [];
      if (!rows.length) {
        missingCount += 1;
        continue;
      }
      cases.push({ code, rows });
    }
    if (!cases.length && plan) {
      res.status(409).json({status:'error',message:'Không có đợt đủ căn cứ lấy bổ sung. Cần quét hoặc xác minh dòng nguồn.',rejected:plan.rejected});
      return true;
    }
    if (!cases.length) {
      res.status(404).json({
        status: 'error',
        message: 'Không Mã BN nào trong danh sách có trong danh sách đã quét. Hãy quét danh sách hoặc kiểm tra lại Mã BN.',
      });
      return true;
    }

    lockKey = admin ? 'archive' : researchScopeKey(req);
    const holder = RESEARCH_SCOPE_LOCKS.get(lockKey);
    if (holder) {
      res.status(409).json({
        status: 'error',
        code: 'RESEARCH_SCOPE_BUSY',
        message: `Kho này đang chạy "${holder.label}" (từ ${holder.since}). Chờ tác vụ đó xong hoặc bấm Dừng rồi thử lại.`,
        busy: { label: holder.label, since: holder.since },
      });
      return true;
    }

    const label = admin ? `Lấy bổ sung hành chánh ${cases.length} đợt` : `Thu thập trực tiếp ${cases.length} người bệnh`;
    lockToken = { label, since: nowIso(), sid: ctx.sid };
    RESEARCH_SCOPE_LOCKS.set(lockKey, lockToken);

    const body = { ...(req.body || {}) };
    const requestedParts = admin ? admin.parts : collection.resolveCollectionParts({ requested: body.parts });
    const headless = admin ? true : researchHeadlessFromBody(body);

    const task = beginResearchTask(sc.runDir, {
      type: 'collect_patient_batch',
      label,
      status: 'queued',
      scope: sc.scope,
      run_id: sc.runId,
      message: admin ? `Đã nhận ${cases.length} đợt đã chọn; sẽ lấy theo hàng đợi chung.` : `Đã nhận ${cases.length}/${patientCodes.length} Mã BN; sẽ lấy tuần tự từng ca.`,
    });

    if (sc.isArchive) updateArchive({ active_run_id: sc.runId, active_mode: 'collect_patient_batch' });

    res.status(202).json({
      status: 'accepted',
      message: admin ? `Đã nhận ${cases.length} đợt đã chọn. Máy chủ sẽ lấy qua hàng đợi chung.` : `Đã nhận ${cases.length} Mã BN. Máy chủ sẽ lấy lần lượt từng ca.`,
      run_id: sc.runId,
      task_id: task.id,
      direct_patient_batch: true,
      requested_count: patientCodes.length,
      accepted_count: cases.length,
      missing_count: missingCount,
      ...(plan?{rejected:plan.rejected}:{}),
    });

    const queued = enqueueHeavy(ctx.sid, async () => {
      let completed = 0;
      let failed = 0;
      let attention = 0;
      let pending = 0;
      let cancelled = false;
      const report = (message) => updateResearchTask(sc.runDir, task.id, { status: 'running', message, total: cases.length, completed, failed });

      try {
        // Lấy CẢ LÔ trong ít phiên Chrome nhất: phần hồ sơ/y lệnh gộp nhiều ca/1 lần đăng nhập
        // (hchanh_fetch theo lô), XN/CĐHA cả lô trong 1 lần đăng nhập. Trước đây mỗi ca mở Chrome
        // và đăng nhập EMR 2 lần (20 ca = 40 lần đăng nhập).
        const allRows = cases.flatMap(c => c.rows);
        // Tiến độ phần hồ sơ/y lệnh theo từng ca: đếm ca có kết quả mới trong file tiến độ.
        const startedIso = nowIso();
        const keysByCase = cases.map(c => c.rows.map(row => researchHchanhMeta(row, sc.runId).source_key));
        let step = '';
        const tick = () => {
          if (!step) return;
          let extra = '';
          if (step.includes('hồ sơ')) {
            const hp = readJsonSafe(path.join(sc.runDir, 'hchanh_auto_progress.json'), {}) || {};
            const finished = keysByCase.filter(keys => keys.every(k => String(hp[k]?.finished_at || '') >= startedIso)).length;
            extra = ` — ${finished}/${cases.length} ca`;
          }
          report(admin?`Lấy hành chánh ${cases.length} đợt: ${step}${extra} (qua các lô tuần tự của worker).`:`Cả lô ${cases.length} ca: ${step}${extra} (đăng nhập EMR một lần cho cả lô, không đăng nhập lại từng ca).`);
        };
        const ticker = setInterval(tick, 5000);
        let outcome;
        try {
          outcome = await runDirectPatientNoFinalize(ctx, sc, allRows, requestedParts, headless, (next) => { step = next; tick(); });
        } finally {
          clearInterval(ticker);
        }
        cancelled = Boolean(outcome?.cancelled) || isCancelRequested(ctx.sid);

        // Kết quả từng ca: phần hành chánh theo trạng thái từng lượt trong file tiến độ; XN/CĐHA
        // chạy chung một tiến trình nên lỗi (nếu có) là lỗi của cả lô.
        const hcProgress = readJsonSafe(path.join(sc.runDir, 'hchanh_auto_progress.json'), {}) || {};
        for (const [index, c] of cases.entries()) {
          const errors = caseErrorsForBatch({ rows: c.rows, hcProgress, results: outcome?.results || {}, runId: sc.runId });
          if(admin){
            const fresh=c.rows.map(row=>hcProgress[researchHchanhMeta(row,sc.runId).source_key]);
            if(fresh.some(p=>!p||String(p.finished_at||'')<startedIso||!['done','partial','error'].includes(p.status))){pending++;continue;}
            if(fresh.some(p=>p.status==='error')){failed++;continue;}
            if(fresh.some(p=>p.status==='partial')){attention++;continue;}
            completed++;continue;
          }
          if (errors.length) {
            failed += 1;
            if (admin) appendResearchRunLog(sc.runDir, `[${new Date().toLocaleString('vi-VN')}] Lấy bổ sung đợt ${index + 1}/${cases.length}: có lỗi; xem trạng thái thu thập được phân quyền.`);
            else appendResearchRunLog(sc.runDir, `[${new Date().toLocaleString('vi-VN')}] Lấy trực tiếp ca ${index + 1}/${cases.length} (Mã BN ${c.code}) có lỗi: ${errors.join(' | ')}`);
          } else if (!cancelled) {
            completed += 1;
          }
        }

        // Chuẩn hóa một lần sau cả lô (kể cả khi dừng giữa chừng), xếp hàng chạy nền ở tiến trình
        // riêng: không chặn máy chủ và không giữ khóa Thu thập.
        if (completed > 0 || failed > 0 || attention > 0) {
          syncCollectionLedger(sc.runDir, sc.sourceRows);
          scheduleNormalizeAfterCollection({
            runDir: sc.runDir, runId: sc.runId, isArchive: sc.isArchive, study: sc.study, sourceRows: sc.sourceRows,
            reason: `Sau khi lấy trực tiếp ${cases.length} người bệnh`,
            onDone: () => (sc.isArchive ? updateArchive({ last_normalized_at: nowIso() }) : updateStudy(sc.scope, { last_normalized_at: nowIso() })),
          });
        }

        const metaPatch = {
          last_run_id: sc.runId,
          last_run_at: nowIso(),
          last_collect_at: nowIso(),
        };
        if (sc.isArchive) updateArchive({ ...metaPatch, active_run_id: '', active_mode: '', ...(cancelled ? { stopped_at: nowIso() } : {}) });
        else updateStudy(sc.scope, metaPatch);

        const message = admin ? `Đã ${cancelled?'dừng':'kết thúc'} lấy ${cases.length} đợt: ${completed} có kết quả, ${attention} còn thiếu, ${failed} lỗi, ${pending} chưa xong, ${missingCount} bị loại trước khi lấy. Đối chiếu lại sau chuẩn hóa; chưa xác nhận đủ dữ liệu.` : cancelled
          ? `Đã dừng: hoàn tất ${completed}/${cases.length} ca, lỗi ${failed}. Phần đã lấy được vẫn được giữ.`
          : `Xong: hoàn tất ${completed}/${cases.length} ca, lỗi ${failed}${missingCount ? `, ${missingCount} mã không có trong danh sách đã quét` : ''}${failed ? ' (chi tiết lỗi từng ca trong Xem log chạy)' : ''}. Chuẩn hóa đang chạy nền.`;
        const finalStatus = cancelled ? 'cancelled' : (completed === 0 && (failed > 0 || (admin&&pending===cases.length)) && !attention ? 'error' : 'done');
        finishResearchTask(sc.runDir, task.id, finalStatus, {
          message,
          current: Math.min(completed + failed + attention, cases.length),
          total: cases.length,
          completed,
          failed,
          missing: missingCount,
          ...(admin?{attention,pending}:{}),
        });
        return { cancelled, completed, failed, missing: missingCount };
      } catch (err) {
        cancelled = isCancelRequested(ctx.sid);
        if (sc.isArchive) updateArchive({ active_run_id: '', active_mode: '', ...(cancelled ? { stopped_at: nowIso() } : {}) });
        finishResearchTask(sc.runDir, task.id, cancelled ? 'cancelled' : 'error', {
          message: cancelled ? 'Đã dừng theo yêu cầu.' : String(err?.message || err),
        });
        if (cancelled) return { cancelled: true, completed, failed };
        throw err;
      }
    }, {
      taskType: 'research_collect_patient_batch',
      metadata: { scope_key: lockKey, run_id: sc.runId, patient_count: cases.length },
    });
    lockToken.queue_task_id = queued.taskId || '';

    void queued.catch(err => {
      console.error('[research direct patient batch]', err);
    }).finally(() => {
      if (RESEARCH_SCOPE_LOCKS.get(lockKey) === lockToken) RESEARCH_SCOPE_LOCKS.delete(lockKey);
    });

    return true;
  } catch (err) {
    if (lockKey && lockToken && RESEARCH_SCOPE_LOCKS.get(lockKey) === lockToken) {
      RESEARCH_SCOPE_LOCKS.delete(lockKey);
    }
    if (!adminOnly) console.error(err);
    if (!res.headersSent) res.status(err.status || 500).json({ status: 'error', message: String(err.message || err) });
    return true;
  }
}

router.post('/research/archive/admin-reconciliation/collect', async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  await handleBatch(req,res,'',true);
});

router.post('/research/archive/collect-auto', async (req, res, next) => {
  if (req.body?.patientCodes === undefined) return next();
  await handleBatch(req, res);
});

router.post('/research/studies/:studyId/collect-auto', async (req, res, next) => {
  if (req.body?.patientCodes === undefined) return next();
  await handleBatch(req, res, req.params.studyId);
});

module.exports = router;
module.exports._test = { caseErrorsForBatch };
