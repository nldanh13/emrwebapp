import { getSessionId } from './hooks/useSession.js';
import { logActivity } from './utils/activityLogger.js';

const APP_TOKEN_KEY = 'emr_app_token_v1';
// Thiết bị tin cậy: nhớ đăng nhập qua các lần mở trình duyệt (máy lạ thì mã chỉ sống trong tab).
const REMEMBERED_TOKEN_KEY = 'emr_app_token_trusted_v1';

function getStoredAppToken() {
  // Ưu tiên sessionStorage để mã truy cập tự mất khi đóng tab/trình duyệt.
  // Tương thích ngược: nếu bản cũ đã lưu ở localStorage thì migrate một lần rồi xoá.
  try {
    const sessionToken = sessionStorage.getItem(APP_TOKEN_KEY) || '';
    if (sessionToken) return sessionToken;

    const remembered = localStorage.getItem(REMEMBERED_TOKEN_KEY) || '';
    if (remembered) {
      sessionStorage.setItem(APP_TOKEN_KEY, remembered);
      return remembered;
    }

    const legacyToken = localStorage.getItem(APP_TOKEN_KEY) || '';
    if (legacyToken) {
      sessionStorage.setItem(APP_TOKEN_KEY, legacyToken);
      localStorage.removeItem(APP_TOKEN_KEY);
      return legacyToken;
    }
  } catch {}
  return '';
}

function setStoredAppToken(token) {
  try {
    if (token) sessionStorage.setItem(APP_TOKEN_KEY, token);
    else sessionStorage.removeItem(APP_TOKEN_KEY);
    localStorage.removeItem(APP_TOKEN_KEY);
  } catch {}
}

// Khi mã truy cập bị 401 giữa phiên làm việc (vd admin thu hồi token) — xoá token cũ
// và báo cho AuthGate quay lại màn hình đăng nhập, thay vì window.prompt() thô.
function reportAuthRequired() {
  setStoredAppToken('');
  try { localStorage.removeItem(REMEMBERED_TOKEN_KEY); } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('emr:auth-required'));
  }
}

function headers(extra = {}) {
  const token = getStoredAppToken();
  return {
    'Content-Type': 'application/json',
    'x-session-id': getSessionId(),
    ...(token ? { 'x-app-token': token } : {}),
    ...extra,
  };
}

function cleanApiPath(url) {
  try {
    const u = new URL(String(url), window.location.origin);
    // 'url' che vì /api/inspect-emr-page nhận nguyên URL EMR (kèm mã phiên usid/st) —
    // không nên lưu nguyên văn vào log hoạt động.
    for (const key of ['token', 'ott', 'url']) {
      if (u.searchParams.has(key)) u.searchParams.set(key, '[hidden]');
    }
    const qs = u.searchParams.toString();
    return u.pathname.replace(/^\/api\/?/, '/api/') + (qs ? `?${qs}` : '');
  } catch {
    return String(url || '').replace(/([?&](token|ott)=)[^&]+/gi, '$1[hidden]');
  }
}

function apiActionLabel(method, url) {
  const path = cleanApiPath(url).split('?')[0];
  const map = {
    'GET /api/run-scan': 'quét danh sách bệnh nhân',
    'GET /api/run-emr-structure-scan': 'dò cấu trúc EMR',
    'GET /api/inspect-emr-page': 'dò cấu trúc 1 trang EMR',
    'POST /api/run-emr-case-probe': 'dò theo ca trên EMR',
    'GET /api/emr-case-probe': 'tải báo cáo dò theo ca',
    'GET /api/get-raw': 'tải dữ liệu thô',
    'GET /api/data': 'tải danh sách xếp phòng',
    'POST /api/save': 'lưu xếp phòng',
    'GET /api/room-mismatches': 'kiểm tra phòng lệch giữa board và dữ liệu y lệnh',
    'POST /api/fix-rooms': 'đồng bộ lại phòng cho dữ liệu y lệnh đã lấy',
    'POST /api/run-details': 'lấy y lệnh/dữ liệu chi tiết',
    'POST /api/remove-details-rooms': 'xoá dữ liệu y lệnh đã lấy nhầm phòng',
    'POST /api/run-details-one': 'cập nhật y lệnh một người bệnh',
    'GET /api/lab-results': 'tải kết quả xét nghiệm đã lưu',
    'POST /api/lab-results/fetch': 'lấy kết quả xét nghiệm trong ngày',
    'GET /api/run-postprocess': 'xử lý và phân loại dữ liệu',
    'GET /api/has-processed': 'kiểm tra dữ liệu đã xử lý',
    'GET /api/get-patients': 'tải danh sách người bệnh đã xử lý',
    'POST /api/update-infusion-item': 'sửa thể tích/tốc độ/giờ bắt đầu dịch truyền',
    'GET /api/medication-catalog': 'tải danh mục thuốc',
    'POST /api/medication-catalog': 'thêm thuốc vào danh mục',
    'POST /api/check-input-changes': 'kiểm tra y lệnh mới trước khi nhập',
    'POST /api/run-input-care': 'nhập chăm sóc',
    'POST /api/run-input-infusions': 'nhập dịch truyền',
    'POST /api/run-input-procedures': 'nhập thủ thuật',
    'POST /api/run-input-vtyt': 'nhập/kiểm VTYT',
    'POST /api/preview-input-vtyt': 'quét xem trước VTYT',
    'POST /api/vtyt-catalog/scan-emr': 'dò danh mục VTYT trên EMR',
    'GET /api/vtyt-combos': 'tải danh sách combo VTYT',
    'POST /api/vtyt-combos': 'tạo combo VTYT',
    'GET /api/procedure-templates': 'tải mẫu thủ thuật – phẫu thuật',
    'PUT /api/procedure-templates': 'lưu mẫu thủ thuật – phẫu thuật',
    'POST /api/report-token': 'lấy quyền mở phiếu in',
    'GET /api/run-report-infusion': 'mở phiếu PDF',
    'GET /api/data-info': 'kiểm tra trạng thái dữ liệu',
    'GET /api/session-logs': 'tải log session',
    'GET /api/health': 'kiểm tra nhanh hệ thống',
    'GET /api/diagnostics': 'chẩn đoán hệ thống',
    'POST /api/clinic/preview': 'đọc danh sách phòng khám',
    'POST /api/clinic/care-preview': 'tìm người bệnh nhập viện cần nhập chăm sóc',
    'POST /api/clinic/care-order-seeds': 'lấy vị trí đau từ y lệnh đầu tiên',
    'POST /api/clinic/input-care': 'nhập chăm sóc người bệnh nhập viện',
    'POST /api/clinic/monitor/bbhc/prepare': 'soạn nháp Sổ biên bản hội chẩn',
    'POST /api/clinic/monitor/ngoaitru': 'làm điều trị ngoại trú',
    'POST /api/clinic/monitor/bbhc/run': 'lập Sổ biên bản hội chẩn',
    'POST /api/clinic/monitor/tuongtrinh/run': 'in tường trình thủ thuật, phẫu thuật',
    'GET /api/clinic/care-draft': 'tải bản nháp chăm sóc phòng khám',
    'POST /api/hchanh/stay-store/import': 'góp dữ liệu hành chánh vào kho nghiên cứu',
    'GET /api/kho/tong-quan': 'đọc tổng quan kho người bệnh',
    'GET /api/kho/tim': 'tìm người bệnh trong kho',
    'GET /api/kho/benh-nhan': 'đọc hành trình người bệnh',
    'GET /api/kho/luot': 'đọc danh sách lượt khám / nằm viện',
    'POST /api/kho/dong-bo': 'góp dữ liệu đã lấy vào kho người bệnh',
    'GET /api/kho/tai-kham': 'đọc báo cáo tái khám',
    'GET /api/kho/tai-nhap-vien': 'đọc báo cáo tái nhập viện',
    'POST /api/clinic/monitor/start': 'bắt đầu theo dõi phòng khám',
    'POST /api/clinic/monitor/stop': 'dừng theo dõi phòng khám',
    'POST /api/clinic/monitor/refresh': 'làm mới danh sách phòng khám',
    'GET /api/clinic/monitor/state': 'đọc danh sách phòng khám',
    'GET /api/clinic/monitor/trace': 'tải nhật ký quét phòng khám',
    'POST /api/clinic/monitor/complete': 'hoàn tất khám các người bệnh đã sẵn sàng',
    'POST /api/clinic/monitor/weight': 'ghi cân nặng người bệnh',
    'POST /api/clinic/monitor/tasks': 'nhập thủ thuật đã có chỉ định',
    'POST /api/clinic/monitor/auto-tasks': 'bật/tắt tự hoàn thành khi có chỉ định',
    'POST /api/clinic/monitor/list-date': 'đổi ngày danh sách phòng khám',
    'GET /api/clinic/sick-leave': 'tải danh sách người bệnh xin nghỉ ốm',
    'GET /api/clinic/emr-defaults': 'đọc địa chỉ EMR đã khai',
    'POST /api/clinic/sick-leave': 'cập nhật danh sách người bệnh xin nghỉ ốm',
    'GET /api/clinic/admission-care': 'tải nội dung nhập chăm sóc người nhập viện đã lưu',
    'POST /api/clinic/admission-care': 'lưu nội dung nhập chăm sóc người nhập viện',
    'GET /api/data-sessions': 'tải danh sách phiên dữ liệu',
    'DELETE /api/data-sessions': 'xoá phiên dữ liệu',
    'POST /api/cancel': 'huỷ tác vụ đang chạy',
    'GET /api/nurse-settings': 'tải lịch điều dưỡng',
    'POST /api/nurse-settings': 'lưu lịch điều dưỡng',
    'GET /api/admin-nurse-state': 'tải trạng thái kiểm hành chánh',
    'POST /api/admin-nurse-state': 'lưu trạng thái kiểm hành chánh',
    'GET /api/sick-leave-state': 'tải trạng thái đã nộp nghỉ ốm',
    'POST /api/sick-leave-state': 'lưu trạng thái đã nộp nghỉ ốm',
    'GET /api/sick-leave-import': 'tải danh sách BHXH đã nhập gần nhất',
    'POST /api/sick-leave-import': 'nhập danh sách BHXH (.xlsx) để rà soát nghỉ ốm/ra viện',
    'POST /api/sick-leave-import/delete-row': 'xoá dòng đã nhập trong danh sách BHXH',
    'POST /api/sick-leave-launch-bhyt-tool': 'tự khởi động công cụ nhập cổng BHXH',
    'GET /api/bhyt-tool/api/summary': 'tải trạng thái công cụ nhập cổng BHXH',
    'GET /api/bhyt-tool/api/records': 'tải hồ sơ nghỉ ốm của công cụ nhập cổng',
    'GET /api/bhyt-tool/api/browser/status': 'kiểm tra phiên cổng BHXH',
    'GET /api/bhyt-tool/api/browser/captcha': 'lấy mã CAPTCHA cổng BHXH',
    'POST /api/bhyt-tool/api/browser/refresh-captcha': 'đổi mã CAPTCHA cổng BHXH',
    'GET /api/bhyt-tool/api/emr/status': 'kiểm tra phiên EMR của công cụ nhập cổng',
    'GET /api/bhyt-tool/api/emr/grv-defaults': 'tải khoa/bác sĩ mặc định cho giấy ra viện',
    'POST /api/bhyt-tool/api/emr/grv-defaults': 'lưu khoa/bác sĩ mặc định cho giấy ra viện',
    'POST /api/bhyt-tool/api/auto-run': 'chạy quét và nhập nghỉ ốm tự động',
    'POST /api/bhyt-tool/api/run': 'nhập hồ sơ nghỉ ốm lên cổng BHXH',
    'POST /api/bhyt-tool/api/stop': 'dừng nhập cổng BHXH',
    'GET /api/sick-leave-bhyt-account': 'tải tài khoản cổng BHXH đã lưu',
    'POST /api/sick-leave-bhyt-account': 'lưu tài khoản cổng BHXH',
    'POST /api/sick-leave-bhyt-login': 'đăng nhập cổng BHXH bằng mã CAPTCHA',
    'POST /api/check-current-bed': 'kiểm buồng giường hiện tại',

    'POST /api/hchanh/sync': 'đồng bộ danh sách kiểm hồ sơ',
    'GET /api/hchanh/dashboard': 'tải bảng hành chánh/kiểm hồ sơ',
    'POST /api/hchanh/fetch': 'lấy dữ liệu hành chánh/kiểm hồ sơ',
    'GET /api/hchanh/vtyt-draft': 'tải bản nháp VTYT hành chánh',
    'POST /api/hchanh/vtyt-draft': 'lưu bản nháp VTYT hành chánh',
    'DELETE /api/hchanh/vtyt-draft': 'xóa bản nháp VTYT hành chánh',
    'GET /api/hchanh/records-check/dashboard': 'tải danh sách kiểm hồ sơ hoàn tất',
    'POST /api/hchanh/records-check/scan-completed': 'quét danh sách hoàn tất kiểm hồ sơ',
    'POST /api/hchanh/records-check/export-pdf': 'xuất PDF kiểm hồ sơ đã kiểm',
    'POST /api/hchanh/records-check/google-sheet/update-row': 'sửa dòng Google Sheet kiểm hồ sơ',
    'POST /api/hchanh/records-check/paper-checklist': 'cập nhật checklist hồ sơ giấy',
    'GET /api/hchanh/records-check/submissions': 'tải lịch sử nộp hồ sơ',
    'POST /api/hchanh/records-check/submissions/add': 'xếp hồ sơ vào ngày nộp',
    'POST /api/hchanh/records-check/submissions/submit': 'chốt đợt hồ sơ đã nộp',
    'POST /api/hchanh/records-check/submissions/returned': 'đánh dấu hồ sơ bị trả về',
    'POST /api/hchanh/records-check/submissions/remove': 'bỏ hồ sơ khỏi đợt nộp chưa khóa',
    'POST /api/hchanh/records-check/submissions/export-pdf': 'xuất PDF theo ngày nộp hồ sơ',
    'POST /api/hchanh/records-check/submissions/discrepancy': 'ghi nhận sai sót sau bàn giao',
    'POST /api/hchanh/print-billing': 'in/lưu bảng kê hành chánh',
    'POST /api/hchanh/print-discharge-bundle': 'tổng hợp file in ra viện bệnh phòng',
    'GET /api/hchanh/print-ward-list': 'in danh sách xếp phòng',
    'POST /api/hchanh/print-ward-list-pdf': 'lưu PDF danh sách xếp phòng',
    'GET /api/export-data': 'xuất dữ liệu phiên',
    'POST /api/import-data': 'nhập dữ liệu phiên',
    'GET /api/research/studies': 'tải danh sách nghiên cứu',
    'POST /api/research/studies': 'tạo nghiên cứu mới',
  };
  const exact = map[`${method} ${path}`];
  if (exact) return exact;
  if (method === 'DELETE' && path.startsWith('/api/data-sessions/')) return 'xoá phiên dữ liệu';
  if (path.startsWith('/api/research/studies/') && path.endsWith('/cohort')) return 'nạp danh sách nghiên cứu';
  if (path.startsWith('/api/research/studies/') && path.endsWith('/run')) return 'lấy dữ liệu nghiên cứu';
  if (path.startsWith('/api/research/studies/') && path.endsWith('/data')) return 'tải bảng nghiên cứu';
  if (path.startsWith('/api/research/studies/')) return 'tải nghiên cứu';
  return `${method} ${path}`;
}

function summarizeApiBody(body) {
  if (body == null) return null;
  if (Array.isArray(body)) return { type: 'array', count: body.length };
  if (typeof body !== 'object') return { type: typeof body };
  const visibleKeys = Object.keys(body).filter(k => !/password|pass|token|secret|cookie|authorization/i.test(k));
  const out = { type: 'object', keys: visibleKeys.slice(0, 20) };
  for (const key of ['targets', 'rows', 'patients']) {
    if (Array.isArray(body[key])) out[key] = { count: body[key].length };
  }
  if (body.patient) {
    out.patient = {
      ma_bn: body.patient.ma_bn || body.patient.id || body.patient['Mã BN'] || body.patient['Mã YT'] || '',
      so_phong: body.patient.so_phong || body.patient.room || body.patient.Vi_Tri || '',
    };
  }
  for (const key of ['date', 'dateFrom', 'dateTo', 'date_from', 'date_to', 'rooms', 'scope', 'partial']) {
    if (body[key] != null) out[key] = body[key];
  }
  return out;
}

function parseRequestBody(options = {}) {
  const raw = options.body;
  if (!raw || typeof raw !== 'string') return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/**
 * Đọc message lỗi từ response JSON của backend.
 * Tránh mất thông tin như "Python timeout", "thiếu file", "date_from sai định dạng".
 */
// 404 không kèm JSON = máy chủ không có đường dẫn này: thường do vừa cập nhật code (giao diện mới)
// mà máy chủ đang chạy vẫn là bản cũ.
const STALE_SERVER_MESSAGE = 'Máy chủ chưa có chức năng này (404). Thường do vừa cập nhật code nhưng máy chủ chưa khởi động lại: tắt máy chủ rồi chạy lại npm start (lúc không có tác vụ nào đang chạy).';

async function extractErrorMessage(res) {
  try {
    const data = await res.json();
    return data?.message || (res.status === 404 ? STALE_SERVER_MESSAGE : `${res.status} ${res.statusText}`);
  } catch {
    return res.status === 404 ? STALE_SERVER_MESSAGE : `${res.status} ${res.statusText}`;
  }
}

async function fetchWithAuth(url, options = {}, retryAuth = true, details = null) {
  const res = await fetch(url, options);
  if (res.status === 401 && retryAuth) {
    if (details) logActivity('api.auth.required', { ...details, status: res.status });
    reportAuthRequired();
  }
  // Thiết bị bị thu hồi giữa phiên (hoặc chưa tin cậy): chuyển sang trang đăng ký thiết bị.
  if (res.status === 403 && res.headers?.get?.('x-device-required') === '1' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('emr:device-untrusted'));
  }
  return res;
}

async function request(url, options = {}, retryAuth = true) {
  const method = String(options.method || 'GET').toUpperCase();
  const label = apiActionLabel(method, url);
  const started = Date.now();
  const details = {
    method,
    url: cleanApiPath(url),
    label,
    body: summarizeApiBody(parseRequestBody(options)),
  };
  logActivity('api.request.start', details);

  let res;
  try {
    res = await fetchWithAuth(url, options, retryAuth, details);
  } catch (err) {
    logActivity('api.request.error', {
      ...details,
      duration_ms: Date.now() - started,
      message: String(err.message || err),
    });
    throw err;
  }

  if (res.ok) {
    const data = await res.json();
    logActivity('api.request.ok', {
      ...details,
      status: res.status,
      duration_ms: Date.now() - started,
      result: {
        status: data?.status || '',
        count: data?.count ?? data?.patients?.length ?? data?.rows?.length ?? data?.items?.length ?? '',
        message: data?.message || '',
      },
    });
    return data;
  }

  const msg = await extractErrorMessage(res);
  logActivity('api.request.error', {
    ...details,
    status: res.status,
    duration_ms: Date.now() - started,
    message: msg,
  });
  const error = new Error(msg);
  error.status = res.status;
  throw error;
}

// ── Đăng nhập ────────────────────────────────────────────────────────────────
// Không dùng request()/get() vì lỗi 401 ở đây là trạng thái bình thường (chưa
// đăng nhập), không phải lỗi cần throw/log như các API nghiệp vụ khác.
export async function getAuthMe() {
  try {
    const res = await fetch('/api/auth/me', { headers: headers() });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: String(err?.message || err) };
  }
}

// Tên + mật khẩu → mã truy cập (máy chủ trả mã sẵn có của người đó). Lỗi trả về câu tiếng Việt.
export async function loginWithPassword(username, password) {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.token) return { ok: true, token: data.token };
    return { ok: false, message: data?.message || 'Không đăng nhập được. Kiểm tra mạng rồi thử lại.' };
  } catch (_) {
    return { ok: false, message: 'Không kết nối được máy chủ. Kiểm tra wifi/mạng rồi thử lại.' };
  }
}

export function setAuthToken(token) { setStoredAppToken(String(token || '').trim()); }
export function clearAuthToken() {
  setStoredAppToken('');
  try { localStorage.removeItem(REMEMBERED_TOKEN_KEY); } catch {}
}
// Gọi khi máy chủ xác nhận đây là thiết bị tin cậy: lần sau mở lại không phải đăng nhập.
export function rememberAuthOnTrustedDevice(trusted) {
  try {
    const token = sessionStorage.getItem(APP_TOKEN_KEY) || '';
    if (trusted && token) localStorage.setItem(REMEMBERED_TOKEN_KEY, token);
    else localStorage.removeItem(REMEMBERED_TOKEN_KEY);
  } catch {}
}

async function get(url) {
  return request(url, { headers: headers() });
}

async function post(url, body) {
  return request(url, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
}

async function del(url) {
  return request(url, {
    method: 'DELETE',
    headers: headers(),
  });
}

function parseDownloadFilename(disposition, fallback) {
  const s = String(disposition || '');
  const utf = s.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf) { try { return decodeURIComponent(utf[1]); } catch {} }
  const plain = s.match(/filename=\"?([^\";]+)\"?/i);
  return plain?.[1] || fallback;
}

async function downloadBlob(url, fallbackFilename, { method = 'GET', body = null } = {}) {
  const label = apiActionLabel(method, url);
  const details = { method, url: cleanApiPath(url), label, body: null };
  logActivity('api.request.start', details);
  const started = Date.now();
  let res;
  try {
    const init = body == null ? { headers: headers() } : { method, headers: headers(), body: JSON.stringify(body) };
    res = await fetchWithAuth(url, init, true, details);
  } catch (err) {
    logActivity('api.request.error', { ...details, duration_ms: Date.now() - started, message: String(err.message || err) });
    throw err;
  }
  if (!res.ok) {
    const msg = await extractErrorMessage(res);
    logActivity('api.request.error', { ...details, status: res.status, duration_ms: Date.now() - started, message: msg });
    throw new Error(msg);
  }
  const blob = await res.blob();
  const filename = parseDownloadFilename(res.headers.get('Content-Disposition'), fallbackFilename);
  logActivity('api.request.ok', { ...details, status: res.status, duration_ms: Date.now() - started, result: { filename, size: blob.size } });
  return { blob, filename };
}

async function openHtmlBlobInNewTab(url, fallbackTitle = 'emr_print.html') {
  const popup = typeof window !== 'undefined' ? window.open('', '_blank') : null;
  if (popup) {
    popup.document.write('<!doctype html><meta charset="utf-8"><title>Đang tải...</title><body>Đang tải phiếu in...</body>');
    popup.document.close();
  }

  const method = 'GET';
  const label = apiActionLabel(method, url);
  const details = { method, url: cleanApiPath(url), label, body: null };
  const started = Date.now();
  logActivity('api.request.start', details);

  let res;
  try {
    res = await fetchWithAuth(url, { headers: headers({ Accept: 'text/html' }) }, true, details);
  } catch (err) {
    if (popup) popup.close();
    logActivity('api.request.error', { ...details, duration_ms: Date.now() - started, message: String(err.message || err) });
    throw err;
  }

  if (!res.ok) {
    if (popup) popup.close();
    const msg = await extractErrorMessage(res);
    logActivity('api.request.error', { ...details, status: res.status, duration_ms: Date.now() - started, message: msg });
    throw new Error(msg);
  }

  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(new Blob([blob], { type: 'text/html;charset=utf-8' }));
  if (popup) {
    popup.location.replace(blobUrl);
  } else if (typeof window !== 'undefined') {
    window.open(blobUrl, '_blank');
  }
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5 * 60 * 1000);
  logActivity('api.request.ok', { ...details, status: res.status, duration_ms: Date.now() - started, result: { filename: fallbackTitle, size: blob.size } });
  return { blobUrl, size: blob.size };
}

async function put(url, body) {
  return request(url, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify(body),
  });
}

async function patch(url, body) {
  return request(url, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
}

// ── Scan ──────────────────────────────────────────────────────────────────────
export const runScan = () => get('/api/run-scan');
export const runEmrStructureScan = () => get('/api/run-emr-structure-scan');
export const runEmrCaseProbe = (cases) => post('/api/run-emr-case-probe', { cases });
export const getEmrCaseProbe = () => get('/api/emr-case-probe');
export const inspectEmrPage = (url) => get(`/api/inspect-emr-page?url=${encodeURIComponent(url)}`);
export const getRaw = () => get('/api/get-raw');

// ── Board (room assignment) ───────────────────────────────────────────────────
export const getBoardData = () => get('/api/data');
export const saveBoardData = (rows) => post('/api/save', rows);
export const getRoomMismatches = () => get('/api/room-mismatches');
export const fixRooms = (patientIds = []) => post('/api/fix-rooms', { patientIds });

// ── Details (fetch Y lệnh per patient) ───────────────────────────────────────
export function runDetails(sortedRows, { dateFrom, dateTo, rooms, partial = false, scope = '', showChrome = false } = {}) {
  const params = new URLSearchParams();
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  if (rooms?.length) params.set('rooms', rooms.join(','));
  if (partial) params.set('partial', '1');
  if (scope) params.set('scope', scope);
  if (showChrome) params.set('show_chrome', '1');
  return post(`/api/run-details?${params}`, sortedRows);
}
export const removeDetailsRooms = (rooms = []) => post('/api/remove-details-rooms', { rooms });


export function runDetailsOne(patient, { dateFrom, dateTo, selectedDates } = {}) {
  return post('/api/run-details-one', {
    patientId: patient?.ma_bn || patient?.id || patient?.['Mã BN'] || patient?.['Mã YT'],
    ho_ten: patient?.ho_ten || patient?.name || patient?.['Họ tên'],
    so_phong: patient?.so_phong || patient?.room || patient?.Vi_Tri,
    thoi_gian_vao_khoa: patient?.thoi_gian_vao_khoa || patient?.tg_vao || patient?.['T/G vào'] || patient?.thoi_gian_vao || patient?.admission_time,
    ten_khoa_dieu_tri: patient?.ten_khoa_dieu_tri || patient?.khoa_dieu_tri || patient?.khoa_chuyen_den || patient?.['Tên khoa điều trị'] || patient?.['Khoa điều trị'] || patient?.['Khoa chuyển đến'] || patient?.department_name || patient?.department,
    dateFrom,
    dateTo,
    selectedDates,
  });
}

// ── Kết quả xét nghiệm trong ngày (chỉ đọc EMR) ─────────────────────────────
export const getLabResults = date => get(`/api/lab-results?date=${encodeURIComponent(date || '')}`);
export function fetchLabResults(date, patients = [], { forceIds = [] } = {}) {
  return post('/api/lab-results/fetch', {
    date,
    force_ids: forceIds,
    patients: patients.map(p => ({
      ma_bn: p?.ma_bn || p?.id || p?.['Mã BN'] || p?.['Mã YT'],
      ho_ten: p?.ho_ten || p?.name || p?.['Họ tên'],
      so_phong: p?.so_phong || p?.room || p?.Vi_Tri,
      thoi_gian_vao_khoa: p?.thoi_gian_vao_khoa || p?.tg_vao || p?.['T/G vào'] || p?.admission_time,
    })),
  });
}

// ── Post-process (classify Y lệnh) ───────────────────────────────────────────
export const runPostprocess = () => get('/api/run-postprocess');
export const hasProcessed = () => get('/api/has-processed');

// ── Patients (processed) ─────────────────────────────────────────────────────
export const getPatients = () => get('/api/get-patients');
export const updateInfusionItem = (ma_bn, ngay_lam, match, updates) =>
  post('/api/update-infusion-item', { ma_bn, ngay_lam, match, updates });

// ── Research ────────────────────────────────────────────────────────────────
export const getResearchArchive = () => get('/api/research/archive');
export const uploadResearchArchiveSource = (payload) => post('/api/research/archive/source', payload);
export const getResearchArchiveData = ({ table = 'patients', runId = 'latest', redact = true } = {}) => {
  const params = new URLSearchParams();
  params.set('table', table);
  if (runId) params.set('runId', runId);
  params.set('redact', redact ? '1' : '0');
  return get(`/api/research/archive/data?${params}`);
};
export const getResearchArchiveCoverage = ({ runId = 'latest' } = {}) => {
  const params = new URLSearchParams();
  if (runId) params.set('runId', runId);
  return get(`/api/research/archive/coverage?${params}`);
};
export const getResearchArchiveProgress = ({ runId = 'latest' } = {}) => {
  const params = new URLSearchParams();
  if (runId) params.set('runId', runId);
  return get(`/api/research/archive/progress?${params}`);
};
export const getResearchIdentifiedAccess = () => get('/api/research/identified-access');
export const getResearchArchivePatientHistory = ({ q = '', runId = 'latest' } = {}) => {
  const params = new URLSearchParams();
  if (runId) params.set('runId', runId);
  if (q) params.set('q', q);
  // Tra cứu luôn trả dữ liệu định danh; server vẫn tự chặn nếu chưa bật
  // EMR_ALLOW_IDENTIFIED_RESEARCH_EXPORT hoặc không phải supervisor/admin.
  params.set('identified', '1');
  return get(`/api/research/archive/patient-history?${params}`);
};
export const getResearchArchiveVariableCatalog = ({ runId = 'latest' } = {}) => {
  const params = new URLSearchParams();
  if (runId) params.set('runId', runId);
  return get(`/api/research/archive/variable-catalog?${params}`);
};
export const getResearchArchiveFieldCatalog = ({ runId = 'latest' } = {}) => {
  const params = new URLSearchParams();
  if (runId) params.set('runId', runId);
  return get(`/api/research/archive/field-catalog?${params}`);
};
export const previewResearchArchiveVariables = (payload = {}) => post('/api/research/archive/variable-preview', payload);
export const exportResearchArchiveVariables = (payload = {}) => downloadBlob('/api/research/archive/variable-export', 'du_lieu_nghien_cuu.csv', { method: 'POST', body: payload });
export const getResearchStudySuggestions = () => get('/api/research/archive/study-suggestions');
export const getResearchArchivePipeline = () => get('/api/research/archive/pipeline');
export const collectResearchAdminReconciliation = ({runId,adminTargets,parts,sourceVersion,allMissing=false}) => post('/api/research/archive/admin-reconciliation/collect?identified=1&purpose=admin_reconciliation',{runId,adminTargets,parts,sourceVersion,allMissing,headless:true});
export const getResearchAdminReconciliation = ({ runId, patientCodes }) => {
  const params = new URLSearchParams({runId, identified:'1', purpose:'admin_reconciliation'});
  return post('/api/research/archive/admin-reconciliation?' + params, {patientCodes});
};
export const getResearchStudyVariableStats = (studyId) => get(`/api/research/studies/${encodeURIComponent(studyId)}/variable-stats`);
export const downloadResearchArchiveCsv = ({ table = 'analysis_ready', runId = 'latest', redact = true } = {}) => {
  const params = new URLSearchParams();
  params.set('table', table);
  if (runId) params.set('runId', runId);
  params.set('redact', redact ? '1' : '0');
  return downloadBlob(`/api/research/archive/export?${params}`, `archive_${table}.csv`);
};
export const finalizeResearchArchiveDataset = () => post('/api/research/archive/finalize-dataset', {});
export const buildResearchArchiveEncodedDataset = () => post('/api/research/archive/build-encoded-dataset', {});
// Tác vụ nghiên cứu đang chạy trên server (kho và các nghiên cứu).
export const getResearchRunning = () => get('/api/research/running');
export const runResearchArchive = (options = {}) => post('/api/research/archive/run', options);
export const runResearchArchivePatientInfo = (options = {}) => post('/api/research/archive/patient-info', options);

export const getResearchArchiveLog = ({ runId = 'latest', lines = 500 } = {}) => {
  const params = new URLSearchParams({ runId, lines });
  return get(`/api/research/archive/log?${params}`);
};
export const getResearchStudyLog = (studyId, { runId = 'latest', lines = 500 } = {}) => {
  const params = new URLSearchParams({ runId, lines });
  return get(`/api/research/studies/${encodeURIComponent(studyId)}/log?${params}`);
};
export const getResearchArchiveCaseTrace = ({ runId = 'latest', limit = 10, redact = true } = {}) => {
  const params = new URLSearchParams({ runId, limit, redact: redact ? '1' : '0' });
  return get(`/api/research/archive/case-trace?${params}`);
};
export const getResearchStudyCaseTrace = (studyId, { runId = 'latest', limit = 10, redact = true } = {}) => {
  const params = new URLSearchParams({ runId, limit, redact: redact ? '1' : '0' });
  return get(`/api/research/studies/${encodeURIComponent(studyId)}/case-trace?${params}`);
};
export const normalizeResearchArchive = () => post('/api/research/archive/normalize', {});
export const cleanResearchArchiveGenerated = (options = {}) => post('/api/research/archive/clean-generated', options);
export const importHchanhToResearchArchive = (options = {}) => post('/api/research/archive/import-hchanh', options);
export const fetchHchanhForResearchArchive = (options = {}) => post('/api/research/archive/fetch-hchanh', options);
export const fetchOrderHistoryForResearchArchive = (options = {}) => post('/api/research/archive/fetch-order-history', options);
export const listResearchStudies = () => get('/api/research/studies');
export const dismissFatalAlert = () => post('/api/research/archive/dismiss-alert', {});
export const deleteResearchStudy = (studyId) =>
  del(`/api/research/studies/${encodeURIComponent(studyId)}`);
export const saveCohortFromFiltered = (studyId, rows) =>
  post(`/api/research/studies/${encodeURIComponent(studyId)}/cohort-from-filtered`, { rows });
export const createResearchStudy = (payload) => post('/api/research/studies', payload);
export const getResearchStudy = (studyId) => get(`/api/research/studies/${encodeURIComponent(studyId)}`);
export const uploadResearchCohort = (studyId, payload) => post(`/api/research/studies/${encodeURIComponent(studyId)}/cohort`, payload);
export const getResearchData = (studyId, { table = 'patients', runId = 'latest', redact = true } = {}) => {
  const params = new URLSearchParams();
  params.set('table', table);
  if (runId) params.set('runId', runId);
  params.set('redact', redact ? '1' : '0');
  return get(`/api/research/studies/${encodeURIComponent(studyId)}/data?${params}`);
};
export const getResearchStudyCoverage = (studyId, { runId = 'latest' } = {}) => {
  const params = new URLSearchParams();
  if (runId) params.set('runId', runId);
  return get(`/api/research/studies/${encodeURIComponent(studyId)}/coverage?${params}`);
};
export const getResearchStudyProgress = (studyId, { runId = 'latest' } = {}) => {
  const params = new URLSearchParams();
  if (runId) params.set('runId', runId);
  return get(`/api/research/studies/${encodeURIComponent(studyId)}/progress?${params}`);
};
export const downloadResearchStudyCsv = (studyId, { table = 'analysis_ready', runId = 'latest', redact = true } = {}) => {
  const params = new URLSearchParams();
  params.set('table', table);
  if (runId) params.set('runId', runId);
  params.set('redact', redact ? '1' : '0');
  return downloadBlob(`/api/research/studies/${encodeURIComponent(studyId)}/export?${params}`, `${studyId}_${table}.csv`);
};
// Phiếu nhập tay (CRF) và lịch theo dõi của nghiên cứu.
export const getResearchStudyCrf = (studyId, { identified = false } = {}) => get(`/api/research/studies/${encodeURIComponent(studyId)}/crf${identified ? '?identified=1' : ''}`);
export const saveResearchStudyCrfForm = (studyId, form) => put(`/api/research/studies/${encodeURIComponent(studyId)}/crf/form`, { form });
export const saveResearchStudyCrfEntry = (studyId, researchCode, entry) => put(`/api/research/studies/${encodeURIComponent(studyId)}/crf/entries/${encodeURIComponent(researchCode)}`, entry);
export const downloadResearchStudyMerged = (studyId) => downloadBlob(`/api/research/studies/${encodeURIComponent(studyId)}/crf/export-merged`, `${studyId}_du_lieu_day_du.csv`);
export const finalizeResearchStudyDataset = (studyId) => post(`/api/research/studies/${encodeURIComponent(studyId)}/finalize-dataset`, {});
export const buildResearchStudyEncodedDataset = (studyId) => post(`/api/research/studies/${encodeURIComponent(studyId)}/build-encoded-dataset`, {});
export const cleanResearchStudyGenerated = (studyId, options = {}) => post(`/api/research/studies/${encodeURIComponent(studyId)}/clean-generated`, options);
export const importResearchFromArchive = (studyId, filters = {}) => post(`/api/research/studies/${encodeURIComponent(studyId)}/import-from-archive`, filters);
export const fetchResearchStudyFromArchive = (studyId) => post(`/api/research/studies/${encodeURIComponent(studyId)}/from-archive`, {});
export const normalizeResearchStudy = (studyId) => post(`/api/research/studies/${encodeURIComponent(studyId)}/normalize`, {});
export const runResearchStudy = (studyId, options = {}) => post(`/api/research/studies/${encodeURIComponent(studyId)}/run`, options);
export const runResearchStudyPatientInfo = (studyId, options = {}) => post(`/api/research/studies/${encodeURIComponent(studyId)}/patient-info`, options);
export const fetchHchanhForResearchStudy = (studyId, options = {}) => post(`/api/research/studies/${encodeURIComponent(studyId)}/fetch-hchanh`, options);
export const fetchOrderHistoryForResearchStudy = (studyId, options = {}) => post(`/api/research/studies/${encodeURIComponent(studyId)}/fetch-order-history`, options);
// Lấy hành chánh + y lệnh trong 1 lần (gộp files)
export const fetchHchanhAllForResearchArchive = (options = {}) => post('/api/research/archive/fetch-hchanh', { ...options, files: ['profile', 'discharge', 'surgery', 'order_history'] });
export const fetchHchanhAllForResearchStudy = (studyId, options = {}) => post(`/api/research/studies/${encodeURIComponent(studyId)}/fetch-hchanh`, { ...options, files: ['profile', 'discharge', 'surgery', 'order_history'] });
// Lấy lại chỗ thiếu
export const refetchMissingResearch = (options = {}) => post('/api/research/refetch-missing', options);

// Thu thập tự động: chỉ lấy phần thiếu/lỗi/đã thay đổi; báo cáo vận hành + danh sách ngoại lệ.
const researchScopePath = (studyId) => (studyId ? `/api/research/studies/${encodeURIComponent(studyId)}` : '/api/research/archive');
export const collectResearchAuto = (studyId, options = {}) => post(`${researchScopePath(studyId)}/collect-auto`, options);
export const getResearchCollectionStatus = (studyId) => get(`${researchScopePath(studyId)}/collection-status`);
// Mô hình màn hình Thu thập dữ liệu: một gói số liệu tính sẵn (UX_RULES mục 9).
export const getResearchCollectionScreen = (studyId) => get(`${researchScopePath(studyId)}/screen/collection`);
export const downloadResearchCollectionExceptions = (studyId) =>
  downloadBlob(`${researchScopePath(studyId)}/collection-exceptions`, `${studyId || 'du_lieu_goc'}_ngoai_le_thu_thap.csv`);
export const getResearchEncounterReviews = (studyId) => get(`${researchScopePath(studyId)}/encounter-reviews`);
export const updateResearchEncounterReview = (studyId, decision) => post(`${researchScopePath(studyId)}/encounter-reviews`, decision);
export const getResearchStudyReadiness = (studyId) => get(`/api/research/studies/${encodeURIComponent(studyId)}/readiness`);
export const updateResearchRefreshPolicy = (studyId, refreshPolicy) =>
  post(`${researchScopePath(studyId)}/refresh-policy`, { refresh_policy: refreshPolicy });
export const getResearchCollectionChanges = (studyId) => get(`${researchScopePath(studyId)}/collection-changes`);
export const updateResearchStudyDataRequirements = (studyId, dataRequirements) =>
  post(`/api/research/studies/${encodeURIComponent(studyId)}/data-requirements`, { data_requirements: dataRequirements });
// Analysis config
export const getAnalysisPresets = () => get('/api/research/analysis-presets');
export const updateStudyAnalysisConfig = (studyId, config) => post(`/api/research/studies/${encodeURIComponent(studyId)}/analysis-config`, config);
export const getDiagnostics = () => get('/api/diagnostics');

export async function checkInputChanges(targets) {
  const url = '/api/check-input-changes';
  const method = 'POST';
  const label = apiActionLabel(method, url);
  const started = Date.now();
  const details = { method, url, label, body: summarizeApiBody(targets) };
  logActivity('api.request.start', details);

  let res;
  try {
    res = await fetchWithAuth(url, {
      method,
      headers: headers(),
      body: JSON.stringify(targets),
    }, true, details);
  } catch (err) {
    logActivity('api.request.error', { ...details, duration_ms: Date.now() - started, message: String(err.message || err) });
    throw err;
  }

  // 409 = phát hiện thay đổi và đã cập nhật dữ liệu; đây là kết quả hợp lệ để UI chặn nhập.
  if (res.status === 409) {
    const data = await res.json();
    logActivity('api.request.ok', {
      ...details,
      status: res.status,
      duration_ms: Date.now() - started,
      result: { status: data?.status || 'changed', message: data?.message || 'Có thay đổi mới' },
    });
    return data;
  }
  if (res.ok) {
    const data = await res.json();
    logActivity('api.request.ok', {
      ...details,
      status: res.status,
      duration_ms: Date.now() - started,
      result: { status: data?.status || '', message: data?.message || '' },
    });
    return data;
  }
  const msg = await extractErrorMessage(res);
  logActivity('api.request.error', { ...details, status: res.status, duration_ms: Date.now() - started, message: msg });
  throw new Error(msg);
}

// ── Input care ────────────────────────────────────────────────────────────────
export const runInputCare = (targets) => post('/api/run-input-care', targets);

// ── Input infusions ───────────────────────────────────────────────────────────
export const runInputInfusions = (targets) => post('/api/run-input-infusions', targets);

// ── Input procedures ─────────────────────────────────────────────────────────
export const runInputProcedures = (targets) => post('/api/run-input-procedures', targets);

// ── Input VTYT ───────────────────────────────────────────────────────────────
export const runInputVTYT = (targets) => post('/api/run-input-vtyt', targets);
export const previewInputVTYT = (targets) => post('/api/preview-input-vtyt', targets);

// ── Report PDF ────────────────────────────────────────────────────────────────
// Dùng One-Time Token (OTT) thay vì APP_TOKEN trực tiếp trên URL.
// APP_TOKEN trên URL lọt vào browser history và server access log — OTT thì không.
//
// Flow:
//  1. POST /api/report-token → { ott }  (token 1 lần, hết hạn sau 2 phút)
//  2. Mở URL /api/run-report-infusion?ott=<ott>&...  (không có APP_TOKEN)

export async function reportUrl({ date, dateFrom, dateTo, rows = null, source = '', start = 0, end = 23, no0 = false }) {
  const p = new URLSearchParams();
  if (dateFrom) { p.set('date_from', dateFrom); p.set('date_to', dateTo || dateFrom); }
  else if (date) p.set('date', date);
  p.set('start', String(start));
  p.set('end', String(end));
  if (no0) p.set('no0', '1');
  p.set('sid', getSessionId());

  // Lấy OTT nếu server đang dùng APP_TOKEN. Snapshot rows (nếu có) được gắn vào
  // OTT ở server để PDF dùng đúng dữ liệu đang hiển thị, không đọc/parsing nguồn lại.
  const report = Array.isArray(rows)
    ? { date: date || '', source: source || '', rows }
    : null;
  const { ott } = await post('/api/report-token', report ? { report } : {});
  if (ott) p.set('ott', ott);

  return `/api/run-report-infusion?${p}`;
}

// ── Data info (for startup choice screen) ────────────────────────────────────
export const getFeatureRegistry = () => get('/api/features');
export const getFeatureDefinition = (featureId) => get(`/api/features/${encodeURIComponent(featureId)}`);
export const updateFeatureState = (featureId, payload) => patch(`/api/features/${encodeURIComponent(featureId)}/state`, payload);
export const resetFeatureState = (featureId) => del(`/api/features/${encodeURIComponent(featureId)}/state`);
export const reloadFeatureRegistry = () => post('/api/features/reload', {});
export const getWorkflows = () => get('/api/workflows');
export const planWorkflow = (workflowId, payload = {}) => post(`/api/workflows/${encodeURIComponent(workflowId)}/plan`, payload);
export const runWorkflow = (workflowId, payload = {}) => post(`/api/workflows/${encodeURIComponent(workflowId)}/run`, payload);
export const getWorkflowRuns = (workflowId = '') => get(`/api/workflows/runs${workflowId ? `?workflow_id=${encodeURIComponent(workflowId)}` : ''}`);
export const getWorkflowRun = (runId) => get(`/api/workflows/runs/${encodeURIComponent(runId)}`);
export const cancelWorkflowRun = (runId) => post(`/api/workflows/runs/${encodeURIComponent(runId)}/cancel`, {});
export const getArtifacts = () => get('/api/artifacts');
export const updateWorkflowState = (workflowId, payload) => patch(`/api/workflows/${encodeURIComponent(workflowId)}/state`, payload);
export const resetWorkflowState = (workflowId) => del(`/api/workflows/${encodeURIComponent(workflowId)}/state`);

export const getDataInfo = () => get('/api/data-info');
export const getSessionLogs = () => get('/api/session-logs');
export const getDataSessions = () => get('/api/data-sessions');
export const deleteDataSession = (sid) => del('/api/data-sessions/' + encodeURIComponent(sid));

// ── Kho chung (workspace mọi máy mở mặc định) ────────────────────────────────
export const getWorkspace = () => get('/api/workspace');
export const setSharedWorkspace = (sid) => put('/api/workspace/shared', sid ? { sid } : {});
export const clearSharedWorkspace = () => del('/api/workspace/shared');

// ── Cancel running task ───────────────────────────────────────────────────────
export const cancelTask = () => post('/api/cancel', {});

// ── Nurse settings ────────────────────────────────────────────────────────────
export const getNurseSettings = () => get('/api/nurse-settings');
export const saveNurseSettings = (payload) => post('/api/nurse-settings', payload);


// ── Điều dưỡng hành chánh ───────────────────────────────────────────────────
export const getAdminNurseState = () => get('/api/admin-nurse-state');
export const saveAdminNurseState = (payload) => post('/api/admin-nurse-state', payload);
export const checkCurrentBed = (patient) => post('/api/check-current-bed', { patient });

// ── Kho người bệnh ───────────────────────────────────────────────────────────
export const getPatientDbSummary = () => get('/api/kho/tong-quan');
export const searchPatientDb = (q) => get(`/api/kho/tim?q=${encodeURIComponent(q || '')}`);
export const getPatientJourney = (maBn) => get(`/api/kho/benh-nhan/${encodeURIComponent(maBn || '')}`);
export const listPatientDbVisits = ({ tu = '', den = '', loai = '', khoa = '', limit = 200, offset = 0 } = {}) =>
  get(`/api/kho/luot?${new URLSearchParams({ tu, den, loai, khoa, limit: String(limit), offset: String(offset) })}`);
export const syncPatientDb = () => post('/api/kho/dong-bo', {});
export const getAppointmentReport = ({ tu = '', den = '', trangThai = '' } = {}) =>
  get(`/api/kho/tai-kham?${new URLSearchParams({ tu, den, trang_thai: trangThai })}`);
export const getReadmissionReport = ({ tu = '', den = '' } = {}) =>
  get(`/api/kho/tai-nhap-vien?${new URLSearchParams({ tu, den })}`);

// ── Phòng khám ───────────────────────────────────────────────────────────────
export const importHchanhStayStore = () => post('/api/hchanh/stay-store/import', {});
export const runClinicPreview = (payload) => post('/api/clinic/preview', payload);
export const prepareClinicBbhc = () => post('/api/clinic/monitor/bbhc/prepare', {});
export const runClinicNgoaiTru = () => post('/api/clinic/monitor/ngoaitru', {});
export const runClinicBbhc = (drafts) => post('/api/clinic/monitor/bbhc/run', { drafts });
export const downloadClinicBbhcPdf = () => downloadBlob('/api/clinic/monitor/bbhc/pdf', 'so_bien_ban_hoi_chan.pdf');
export const printClinicReports = () => post('/api/clinic/monitor/tuongtrinh/run', {});
export const downloadClinicReportsPdf = () => downloadBlob('/api/clinic/monitor/tuongtrinh/pdf', 'tuong_trinh_bhyt.pdf');
export const downloadClinicTrace = () => downloadBlob('/api/clinic/monitor/trace', 'nhat_ky_quet_phong_kham.jsonl');
export const runClinicCarePreview = (payload) => post('/api/clinic/care-preview', payload);
export const runClinicCareOrderSeeds = (payload) => post('/api/clinic/care-order-seeds', payload);
export const getClinicAdmissionCare = (day) => get(`/api/clinic/admission-care?day=${encodeURIComponent(day)}`);
export const saveClinicAdmissionCare = (day, rows) => post('/api/clinic/admission-care', { day, rows });
export const runClinicInputCare = (payload) => post('/api/clinic/input-care', payload);
export const getSickLeaveState = () => get('/api/sick-leave-state');
export const saveSickLeaveState = (payload) => post('/api/sick-leave-state', payload);
export const getSickLeaveImport = () => get('/api/sick-leave-import');
export const importSickLeaveList = (payload) => post('/api/sick-leave-import', payload);
export const deleteSickLeaveImportRow = (payload) => post('/api/sick-leave-import/delete-row', payload);
export const launchBhytTool = () => post('/api/sick-leave-launch-bhyt-tool', {});
// Công cụ nhập cổng BHXH (tools/bhyt_selenium_app): gọi qua máy chủ, không gọi thẳng cổng 5005.
export const getBhytTool = (path) => get(`/api/bhyt-tool${path}`);
export const postBhytTool = (path, body) => post(`/api/bhyt-tool${path}`, body || {});
export const getBhytPortalAccount = () => get('/api/sick-leave-bhyt-account');
export const saveBhytPortalAccount = (account) => post('/api/sick-leave-bhyt-account', account);
export const loginBhytPortal = (captcha) => post('/api/sick-leave-bhyt-login', { captcha });

export const getClinicCareDraft = () => get('/api/clinic/care-draft');
export const startClinicMonitor = (payload) => post('/api/clinic/monitor/start', payload);
export const stopClinicMonitor = () => post('/api/clinic/monitor/stop', {});
export const refreshClinicMonitor = () => post('/api/clinic/monitor/refresh', {});
export const getClinicMonitorState = () => get('/api/clinic/monitor/state');
export const completeReadyClinicPatients = (endOfDay = false) => post('/api/clinic/monitor/complete', { endOfDay });
export const setClinicPatientWeight = (khambenhid, kg) => post('/api/clinic/monitor/weight', { khambenhid, kg });
export const runClinicTasks = () => post('/api/clinic/monitor/tasks', {});
export const setClinicAutoTasks = (enabled) => post('/api/clinic/monitor/auto-tasks', { enabled });
export const setClinicListDate = (date) => post('/api/clinic/monitor/list-date', { date });
export const getClinicSickLeave = () => get('/api/clinic/sick-leave');
export const getClinicEmrDefaults = () => get('/api/clinic/emr-defaults');
export const addClinicSickLeave = (patient) => post('/api/clinic/sick-leave', { action: 'add', patient });
export const removeClinicSickLeave = (patient) => post('/api/clinic/sick-leave', { action: 'remove', patient });

// ── Export / Import session data ──────────────────────────────────────────────

/** Tải dữ liệu session về dưới dạng Blob JSON (không để token trên URL). */
export async function exportData() {
  const url = '/api/export-data';
  const method = 'GET';
  const label = apiActionLabel(method, url);
  const started = Date.now();
  const details = { method, url, label };
  logActivity('api.request.start', details);
  let res;
  try {
    res = await fetchWithAuth(url, { headers: headers() }, true, details);
  } catch (err) {
    logActivity('api.request.error', { ...details, duration_ms: Date.now() - started, message: String(err.message || err) });
    throw err;
  }
  if (!res.ok) {
    const msg = await extractErrorMessage(res);
    logActivity('api.request.error', { ...details, status: res.status, duration_ms: Date.now() - started, message: msg });
    throw new Error(msg);
  }
  logActivity('api.request.ok', { ...details, status: res.status, duration_ms: Date.now() - started, result: { status: 'ok' } });
  return res.blob();
}

export async function importData(bundle) {
  return post('/api/import-data', { bundle });
}

// ── Hành chánh (hchanh) ───────────────────────────────────────────────────────
export const getHchanh_Index     = ()            => get('/api/hchanh/index');
export const syncHchanh          = (patients)    => post('/api/hchanh/sync', patients ? { patients } : {});
export const getHchanh_Dashboard = ()            => get('/api/hchanh/dashboard');
export const saveHchanh_ManualReview = (ma_bn, patchBody = {}) => patch(`/api/hchanh/manual-review/${encodeURIComponent(ma_bn)}`, patchBody);
export const getHchanh_VtytDraft = ()             => get('/api/hchanh/vtyt-draft');
export const saveHchanh_VtytDraft = (draft)          => post('/api/hchanh/vtyt-draft', { draft });
export const clearHchanh_VtytDraft = ()               => del('/api/hchanh/vtyt-draft');
export const getRecordsCheckDashboard = ()       => get('/api/hchanh/records-check/dashboard');
export const getRecordsCheckGoogleSheet = ()      => get('/api/hchanh/records-check/google-sheet');
export const syncRecordsCheckGoogleSheet = (options = {}) => post('/api/hchanh/records-check/google-sheet/sync', options);
export const updateRecordsCheckGoogleSheetRow = (payload = {}) => post('/api/hchanh/records-check/google-sheet/update-row', payload);
export const setRecordsCheckChecked = (caseKeyOrKeys, checked) => {
  const caseKeys = Array.isArray(caseKeyOrKeys) ? caseKeyOrKeys.filter(Boolean) : [caseKeyOrKeys].filter(Boolean);
  return post('/api/hchanh/records-check/checked', { case_key: caseKeys[0] || '', case_keys: caseKeys, checked: Boolean(checked) });
};
export const startRecordsCheckFetchBatch = (payload = {}) => post('/api/hchanh/records-check/fetch-batch', payload);
export const stopRecordsCheckFetchBatch = () => post('/api/hchanh/records-check/stop', {});
export const exportRecordsCheckPdf = (payload = {}) => post('/api/hchanh/records-check/export-pdf', payload);
export const setRecordsCheckPaperChecklist = (caseKeyOrKeys, patch, actor = '') => {
  const caseKeys = Array.isArray(caseKeyOrKeys) ? caseKeyOrKeys.filter(Boolean) : [caseKeyOrKeys].filter(Boolean);
  return post('/api/hchanh/records-check/paper-checklist', { case_keys: caseKeys, patch: patch || {}, actor });
};
export const getRecordsCheckSubmissions = () => get('/api/hchanh/records-check/submissions');
export const addRecordsCheckSubmission = (payload = {}) => post('/api/hchanh/records-check/submissions/add', payload);
export const submitRecordsCheckSubmission = (payload = {}) => post('/api/hchanh/records-check/submissions/submit', payload);
export const markRecordsCheckSubmissionReturned = (payload = {}) => post('/api/hchanh/records-check/submissions/returned', payload);
export const removeRecordsCheckSubmissionItems = (payload = {}) => post('/api/hchanh/records-check/submissions/remove', payload);
export const exportRecordsCheckSubmissionPdf = (payload = {}) => post('/api/hchanh/records-check/submissions/export-pdf', payload);

// Tab chờ cho PDF: phải mở ngay lúc bấm nút (trước mọi await), nếu không trình duyệt chặn cửa sổ bật lên.
export function openPendingPdfTab() {
  const popup = typeof window !== 'undefined' ? window.open('', '_blank') : null;
  try {
    popup?.document.write('<!doctype html><meta charset="utf-8"><title>Đang tạo PDF...</title><body>Đang tạo PDF, vui lòng chờ...</body>');
    popup?.document.close();
  } catch {}
  return popup;
}

// Mở PDF Trả HSBA vừa xuất. Không mở thẳng đường dẫn /api/... vì tab mới không mang mã đăng nhập
// (máy chủ bật đăng nhập sẽ trả 401); tải kèm mã đăng nhập rồi mở bản tải về.
export async function openRecordsCheckPdf(url, popup = null) {
  let blob;
  try {
    ({ blob } = await downloadBlob(url, 'ho_so.pdf'));
  } catch (err) {
    try { popup?.close(); } catch {}
    throw err;
  }
  const blobUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
  if (popup) popup.location.replace(blobUrl);
  else if (typeof window !== 'undefined') window.open(blobUrl, '_blank');
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5 * 60 * 1000);
  return { blobUrl };
}
export const addRecordsCheckSubmissionDiscrepancy = (payload = {}) => post('/api/hchanh/records-check/submissions/discrepancy', payload);
export const scanRecordsCheckCompleted = (options = {}) => {
  const hasHeadless = Object.prototype.hasOwnProperty.call(options || {}, 'headless')
    || Object.prototype.hasOwnProperty.call(options || {}, 'hidden')
    || Object.prototype.hasOwnProperty.call(options || {}, 'run_hidden')
    || Object.prototype.hasOwnProperty.call(options || {}, 'runHidden');
  return post('/api/hchanh/records-check/scan-completed', {
    ...(options?.date_from || options?.dateFrom ? { date_from: options.date_from || options.dateFrom } : {}),
    ...(options?.date_to || options?.dateTo ? { date_to: options.date_to || options.dateTo } : {}),
    ...(hasHeadless ? { headless: Boolean(options.headless ?? options.hidden ?? options.run_hidden ?? options.runHidden) } : { headless: true }),
  });
};
export const getHchanh_Patient   = (ma_bn)       => get(`/api/hchanh/patient/${encodeURIComponent(ma_bn)}`);
export const fetchHchanh         = (ma_bn, scope, files, dateFrom, dateTo, options = {}) => {
  const inpatientStatus = String(options?.inpatient_status || options?.inpatientStatus || options?.status || '').trim();
  const caseKey = String(options?.case_key || options?.caseKey || options?.encounter_key || options?.encounterKey || '').trim();
  const hasHeadless = Object.prototype.hasOwnProperty.call(options || {}, 'headless')
    || Object.prototype.hasOwnProperty.call(options || {}, 'hidden')
    || Object.prototype.hasOwnProperty.call(options || {}, 'run_hidden')
    || Object.prototype.hasOwnProperty.call(options || {}, 'runHidden');
  return post('/api/hchanh/fetch', {
    ma_bn,
    scope,
    ...(files ? { files } : {}),
    ...(dateFrom ? { date_from: dateFrom, date_to: dateTo || dateFrom } : {}),
    ...(inpatientStatus ? { inpatient_status: inpatientStatus } : {}),
    ...(caseKey ? { case_key: caseKey, records_check: true } : {}),
    ...(options?.records_check || options?.recordsCheck ? { records_check: true } : {}),
    ...(hasHeadless ? { headless: Boolean(options.headless ?? options.hidden ?? options.run_hidden ?? options.runHidden) } : {}),
  });
};
export const getHchanh_Tickets   = ()            => get('/api/hchanh/tickets');
export const createHchanh_Ticket = (ma_bn, payload = {}) => post('/api/hchanh/ticket', { ma_bn, ...payload });
export const updateHchanh_Ticket = (ticketId, payload)   => patch(`/api/hchanh/ticket/${encodeURIComponent(ticketId)}`, payload);
export const createHchanh_Snapshot = (kind)     => post(`/api/hchanh/snapshot/${encodeURIComponent(kind)}`, {});
export const getHchanh_Snapshot  = ()           => get('/api/hchanh/snapshot');
export const clearHchanh_Patient = (ma_bn)      => post('/api/hchanh/clear-patient', { ma_bn });
export const clearHchanh         = ()           => post('/api/hchanh/clear', {});

export const rescanHchanh        = (ma_bn)       => post('/api/hchanh/rescan', { ma_bn });
export const openHchanh_BedEdit = (ma_bn, dateTo = '') => post('/api/hchanh/open-bed-edit', { ma_bn, ...(dateTo ? { date_to: dateTo } : {}) });
export const printHchanh_BillingPdf = (ma_bn, ho_ten = '', dateTo = '') => post('/api/hchanh/print-billing', { ma_bn, ho_ten, ...(dateTo ? { date_to: dateTo } : {}) });
export async function downloadHchanh_BillingPdf(fileName) {
  const res = await fetchWithAuth(`/api/hchanh/printed-billing/${encodeURIComponent(fileName)}`, { headers: headers() });
  if (!res.ok) throw new Error(await extractErrorMessage(res));
  return res.blob();
}

export const printWard_DischargeBundle = (ma_bn, ho_ten = '', dateTo = '', dischargeDate = '') =>
  post('/api/hchanh/print-discharge-bundle', {
    ma_bn,
    ho_ten,
    ...(dateTo ? { date_to: dateTo, selected_dates: [dateTo] } : {}),
    ...(dischargeDate ? { ngay_ra_vien_date: dischargeDate } : {}),
  });
export const printWard_DischargeBundleBatch = (patients = [], dateTo = '', selectedDates = []) =>
  post('/api/hchanh/print-discharge-bundle-batch', {
    patients,
    ...(dateTo ? { date_to: dateTo } : {}),
    ...(Array.isArray(selectedDates) && selectedDates.length ? { selected_dates: selectedDates } : {}),
  });
export async function downloadWard_DischargeBundle(fileName) {
  const res = await fetchWithAuth(`/api/hchanh/discharge-bundle/${encodeURIComponent(fileName)}`, { headers: headers() });
  if (!res.ok) throw new Error(await extractErrorMessage(res));
  return res.blob();
}
export const printHchanh_Ticket  = (ticketId)    => openHtmlBlobInNewTab(`/api/hchanh/ticket/${encodeURIComponent(ticketId)}/print`, `hchanh_ticket_${ticketId}.html`);
export const printHchanh_WardList = ()           => openHtmlBlobInNewTab('/api/hchanh/print-ward-list', 'hchanh_danh_sach_xep_phong.html');
export async function downloadWardListPdf(patients = []) {
  const url = '/api/hchanh/print-ward-list-pdf';
  const res = await fetchWithAuth(url, {
    method: 'POST',
    headers: headers({ Accept: 'application/pdf' }),
    body: JSON.stringify({ patients }),
  });
  if (!res.ok) throw new Error(await extractErrorMessage(res));
  return {
    blob: await res.blob(),
    filename: parseDownloadFilename(res.headers.get('Content-Disposition'), `DANH_SACH_XEP_PHONG_${new Date().toISOString().slice(0, 10)}.pdf`),
  };
}
export async function exportHchanh_Issues(format = 'csv', owner = '') {
  const qs  = new URLSearchParams({ format, ...(owner ? { owner } : {}) }).toString();
  const url = `/api/hchanh/export/issues?${qs}`;
  const res = await fetchWithAuth(url, { headers: headers() });
  return res;
}

// ── VTYT Catalog ──────────────────────────────────────────────────────────────
export const getVtytCatalog      = ()              => get('/api/vtyt-catalog');
export const updateVtytCatalog   = (key, body)    => patch(`/api/vtyt-catalog/${encodeURIComponent(key)}`, body);
export const resetVtytCatalog    = (key)           => post(`/api/vtyt-catalog/reset/${encodeURIComponent(key)}`, {});
export const scanVtytCatalogEmr  = (maBn, queries) => post('/api/vtyt-catalog/scan-emr', { ma_bn: maBn, queries });
export const getVtytCatalogEmrScan = ()            => get('/api/vtyt-catalog/emr-scan');
export const getVtytCombos          = ()            => get('/api/vtyt-combos');
export const createVtytCombo        = (body)        => post('/api/vtyt-combos', body);
export const updateVtytCombo        = (id, body)    => patch(`/api/vtyt-combos/${encodeURIComponent(id)}`, body);
export const deleteVtytCombo        = (id)          => del(`/api/vtyt-combos/${encodeURIComponent(id)}`);

// ── Mẫu thủ thuật – phẫu thuật theo DVKT ─────────────────────────────────────
export const getProcedureTemplates  = ()            => get('/api/procedure-templates');
export const saveProcedureTemplates = (templates)   => put('/api/procedure-templates', { templates });

// ── Danh mục thuốc ────────────────────────────────────────────────────────────
export const getMedicationCatalog    = ()           => get('/api/medication-catalog');
export const createMedicationCatalog = (body)        => post('/api/medication-catalog', body);
export const updateMedicationCatalog = (key, body)  => patch(`/api/medication-catalog/${encodeURIComponent(key)}`, body);
export const deleteMedicationCatalog = (key)         => del(`/api/medication-catalog/${encodeURIComponent(key)}`);
export const checkMedicationDilution = (body)       => post('/api/medication-catalog/dilution-check', body);
export const getMedicationBuiltin    = ()           => get('/api/medication-catalog/builtin');
export const getDilutionStats       = (refresh = false) => get(`/api/medication-catalog/dilution-stats${refresh ? '?refresh=1' : ''}`);
export const getCatalogCleanup       = ()           => get('/api/medication-catalog/cleanup');
export const applyCatalogCleanup     = (keys)       => post('/api/medication-catalog/cleanup', { keys });
export const getNewDrugs             = ()           => get('/api/medication-catalog/new-drugs');
export const ignoreNewDrug           = (key, ignore = true) => post('/api/medication-catalog/new-drugs/ignore', { key, ignore });
export const getArchiveDrugNames      = ()           => get('/api/medication-catalog/archive-drug-names');
export const assignMedicationIngredient = (body)      => post('/api/medication-catalog/assign-ingredient', body);

// ── Đường dùng (model chung + phần tự cài) ───────────────────────────────────
export const getRouteTable    = ()     => get('/api/routes');
export const saveCustomRoutes = (body) => put('/api/routes/custom', body);

// ── Thiết lập tài khoản (admin) ─────────────────────────────────────────────
export const getAdminUsers    = ()           => get('/api/admin/users');
// Thiết bị tin cậy (src/utils/deviceTrust.js ký từng yêu cầu; đây là các lệnh quản lý).
export const getDeviceStatus  = ()           => get('/api/devices/me');
export const listDevices      = ()           => get('/api/devices');
export const registerDevice   = (name, publicKey) => post('/api/devices/register', { name, public_key: publicKey });
export const approveDevice    = (id, setupCode)   => post(`/api/devices/${encodeURIComponent(id)}/approve`, setupCode ? { setup_code: setupCode } : {});
export const revokeDevice     = (id)         => post(`/api/devices/${encodeURIComponent(id)}/revoke`, {});
export const createAdminUser  = (body)        => post('/api/admin/users', body);
export const updateAdminUser  = (id, body)   => patch(`/api/admin/users/${encodeURIComponent(id)}`, body);
export const deleteAdminUser  = (id)          => del(`/api/admin/users/${encodeURIComponent(id)}`);
export const getFetchAccounts  = ()          => get('/api/fetch-accounts');
export const saveFetchAccounts = (body)      => put('/api/fetch-accounts', body);

// ── Tài khoản EMR theo điều dưỡng (ca làm/ca trực — admin) ──────────────────
export const getNurseEmrAccounts  = ()      => get('/api/nurse-emr-accounts');
export const saveNurseEmrAccounts = (body)  => post('/api/nurse-emr-accounts', body);
// Sửa / bỏ tài khoản EMR của MỘT điều dưỡng (giữ nguyên chữ ký và người khác).
export const updateNurseEmrAccount = (name, body) => put(`/api/nurse-emr-accounts/account/${encodeURIComponent(name)}`, body);
export const removeNurseEmrAccount = (name)  => del(`/api/nurse-emr-accounts/account/${encodeURIComponent(name)}`);
export const getEmrAccountOverview = ()      => get('/api/emr-accounts/overview');
// Bác sĩ phòng khám: thêm nhiều người một lần (tên đăng nhập tự tạo); danh sách để chọn khi đăng nhập.
export const addDoctorAccounts    = (body)  => post('/api/nurse-emr-accounts/doctors', body);
export const getClinicDoctorAccounts = ()   => get('/api/clinic/doctor-accounts');
export const saveNurseSignature   = (name, imageDataUrl) => post('/api/nurse-emr-accounts/signature', { name, imageDataUrl });
export const removeNurseSignature = (name)   => del(`/api/nurse-emr-accounts/signature/${encodeURIComponent(name)}`);

// ── Chữ ký bộ phiếu "IN RA VIỆN" ─────────────────────────────────────────────
export const listDischargeBundles = ()             => get('/api/hchanh/discharge-bundles');
export const signDischargeBundle  = (fileName)     => post('/api/hchanh/sign-discharge-bundle', { file_name: fileName });
export const deleteDischargeBundle = (fileName)    => del(`/api/hchanh/discharge-bundle/${encodeURIComponent(fileName)}`);
export const cleanupDischargeBundles = (olderThanDays) => post('/api/hchanh/discharge-bundles/cleanup', { older_than_days: olderThanDays });
export const uploadDischargePdf   = (fileName, pdfDataUrl) => post('/api/hchanh/upload-discharge-pdf', { file_name: fileName, pdf_data_url: pdfDataUrl });

// ── Cầu nối tab EMR (Data Hub trên cloud, EMR chỉ mở được trong bệnh viện) ───────────────────────
// Gọi thẳng, không ghi nhật ký hoạt động: trang cầu nối hỏi việc liên tục, và kết quả chứa nội dung
// trang EMR.
async function bridgeCall(path, body) {
  const res = await fetchWithAuth(path, { method: 'POST', headers: headers(), body: JSON.stringify(body || {}) }, true, null);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.message || (res.status === 404 ? STALE_SERVER_MESSAGE : `Lỗi máy chủ ${res.status}`));
    err.status = res.status;
    err.code = data?.code || '';
    throw err;
  }
  return data;
}
export const getEmrBridgeStatus   = ()     => get('/api/emr-bridge/status');
export const emrBridgeHello       = (body) => bridgeCall('/api/emr-bridge/hello', body);
export const emrBridgePoll        = (id)   => bridgeCall('/api/emr-bridge/poll', { bridge_id: id });
export const emrBridgeResult      = (body) => bridgeCall('/api/emr-bridge/result', body);
export const emrBridgeDisconnect  = (id)   => bridgeCall('/api/emr-bridge/disconnect', { bridge_id: id });
// derivedVariables bỏ trống (undefined) thì máy chủ giữ nguyên biến tự định nghĩa đang có.
export const updateResearchStudyVariables = (studyId, selectedVariables, derivedVariables) =>
  post(`/api/research/studies/${encodeURIComponent(studyId)}/variables`, {
    selected_variables: selectedVariables,
    ...(derivedVariables !== undefined ? { derived_variables: derivedVariables } : {}),
  });
export const previewResearchStudyDerived = (studyId, derivedVariables) =>
  post(`/api/research/studies/${encodeURIComponent(studyId)}/derived-preview`, { derived_variables: derivedVariables });
export const downloadResearchStudyCodebook = (studyId) => downloadBlob(`/api/research/studies/${encodeURIComponent(studyId)}/codebook`, `${studyId}_tu_dien_bien.csv`);
