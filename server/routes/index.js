// server/routes/index.js — Gắn tất cả routes vào /api

'use strict';

const router = require('express').Router();
const { heavyTaskLimiter, readWriteLimiter, researchReadLimiter, clientLogLimiter } = require('../middleware/rate_limit');
const { requestAuditMiddleware } = require('../services/activity_logger');
const { featureGate } = require('../middleware/feature_gate');
const { resourceConcurrency } = require('../middleware/resource_concurrency');
const { idempotencyMiddleware } = require('../middleware/idempotency');
const { dangerousActionDedupe } = require('../middleware/dangerous_action_dedupe');

// Endpoint kích hoạt Python process — giới hạn 5 lần/phút/session
const HEAVY_TASK_ROUTES = [
  '/hchanh/fetch',
  '/hchanh/records-check/scan-completed',
  '/hchanh/rescan',
  '/hchanh/print-billing',
  '/hchanh/print-discharge-bundle',
  '/hchanh/sign-discharge-bundle',
  '/run-scan',
  '/run-emr-structure-scan',
  '/inspect-emr-page',
  '/run-emr-case-probe',
  '/run-details',
  '/run-details-one',
  '/lab-results/fetch',
  '/run-postprocess',
  '/check-input-changes',
  '/run-input-care',
  '/run-input-infusions',
  '/run-input-procedures',
  '/run-input-vtyt',
  '/check-current-bed',
  '/clinic/preview',
  '/clinic/care-preview',
  '/clinic/care-order-seeds',
  '/clinic/input-care',
  '/research/archive/run',
  '/research/archive/patient-info',
  '/research/archive/fetch-hchanh',
  '/research/archive/fetch-order-history',
  '/research/archive/collect-auto',
  '/research/archive/admin-reconciliation/collect',
  '/research/archive/normalize',
  '/research/archive/finalize-dataset',
  '/research/archive/build-encoded-dataset',
  '/research/refetch-missing',
  '/research/studies/:studyId/patient-info',
  '/research/studies/:studyId/fetch-hchanh',
  '/research/studies/:studyId/fetch-order-history',
  '/research/studies/:studyId/collect-auto',
  '/research/studies/:studyId/import-from-archive',
  '/research/studies/:studyId/from-archive',
  '/research/studies/:studyId/normalize',
  '/research/studies/:studyId/finalize-dataset',
  '/research/studies/:studyId/build-encoded-dataset',
  '/run-report-infusion',
  '/workflows/:workflowId/run',
];
router.use(HEAVY_TASK_ROUTES, heavyTaskLimiter);

// Research có auto-poll tiến độ và nhiều API đọc nhỏ; dùng limiter riêng cao hơn.
// Các route chạy Python/ghi dữ liệu nặng vẫn đã bị chặn bởi heavyTaskLimiter ở trên.
router.use('/research', researchReadLimiter);

// Endpoint đọc/ghi nhẹ — giới hạn 60 lần/phút/session
router.use(['/data', '/save', '/get-raw', '/get-patients', '/has-processed', '/data-info', '/nurse-settings', '/admin-nurse-state', '/sick-leave-state', '/sick-leave-import', '/sick-leave-launch-bhyt-tool', '/sick-leave-bhyt-account', '/sick-leave-bhyt-login', '/export-data', '/import-data', '/cancel', '/session-logs', '/data-sessions', '/workspace', '/fetch-accounts', '/emr-accounts', '/hchanh', '/features', '/workflows', '/artifacts', '/report-token', '/clinic/care-draft', '/clinic/monitor', '/kho', '/emr-case-probe'], readWriteLimiter);
router.use('/client-log', clientLogLimiter);
// Health/diagnostics nhẹ — vẫn yêu cầu token nếu EMR_APP_TOKEN được bật.
router.use(['/health', '/diagnostics'], readWriteLimiter);

// Cầu nối tab EMR: trang cầu nối hỏi việc liên tục (long-poll) — không ghi nhật ký từng lần hỏi.
router.use(require('./emr_bridge'));

// Ghi log mọi API sau khi qua giới hạn tần suất.
router.use(requestAuditMiddleware);

// Chặn chạy lặp lại các mutation nặng/nguy hiểm khi người dùng bấm đúp,
// trình duyệt gửi lại request, hoặc hai thiết bị gửi cùng một hành động.
router.use(idempotencyMiddleware);

// Các resource chỉnh tay dùng chung giữa nhiều thiết bị phải kiểm tra version trước khi ghi.
// Middleware này cũng phát resource_changed qua kênh realtime sau khi commit thành công.
router.use(resourceConcurrency);

// Gate dùng registry hiệu lực: chỉ route thuộc module bị tắt mới bị skip.
router.use(featureGate);

// Chặn bấm lặp / retry mạng khiến cùng một thao tác có tác dụng ngoài bị chạy hai lần.
router.use(dangerousActionDedupe);

router.use(require('./health'));
router.use(require('./features'));
router.use(require('./workflows'));
router.use(require('./activity_log'));
router.use(require('./scan'));
router.use(require('./emr_structure_scan'));
router.use(require('./board'));
router.use(require('./workspace'));
// Phải đứng trước details.js vì details.js vẫn có /cancel legacy theo session.
router.use(require('./cancel_scope'));
router.use(require('./details'));
router.use(require('./patients'));
router.use(require('./lab_results'));
router.use(require('./nurse'));
router.use(require('./nurse_emr_accounts'));
router.use(require('./fetch_accounts'));
router.use(require('./emr_accounts'));
router.use(require('./admin_nurse'));
router.use(require('./sick_leave'));
router.use(require('./clinic'));
router.use(require('./procedure_templates'));
router.use(require('./hchanh'));
router.use(require('./patient_db'));
router.use(require('./vtyt_catalog'));
router.use(require('./medication_catalog'));
router.use(require('./route_table'));
// Batch Mã BN phải đứng trước route collect-auto 1 Mã BN để giữ nguyên thứ tự người dùng dán.
router.use(require('./research_collection_batch'));
// Phải đứng trước research.js: hai endpoint collect-auto được trả 202 ngay và chạy nền;
// các route collection-status/ngoại lệ vẫn do research_collection.js hiện hữu xử lý.
router.use(require('./research_collection_async'));
router.use(require('./research'));
router.use(require('./report'));
router.use(require('./data_transfer'));
router.use(require('./admin_users'));
router.use(require('./devices'));

module.exports = router;
