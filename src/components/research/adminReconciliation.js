// Đối chiếu bản sao Excel với bảng chuẩn hóa; không sửa dữ liệu nguồn.
const value = v => String(v ?? '').trim();
export const MAX_CASES = 200;

// CSV/TSV có dấu ngoặc kép, dấu phân cách và xuống dòng trong ô.
export function readGrid(raw, delimiter = '\t', limit = 250000) {
  const s = String(raw ?? '').replace(/^\uFEFF/, '');
  const lines = [];
  let row = [], field = '', quoted = false, closed = false;
  const finishField = () => { row.push(field); field = ''; closed = false; };
  const finishRow = () => {
    finishField();
    if (row.some(v => value(v))) lines.push(row);
    if (lines.length > limit + 1) throw new Error('Bảng quá lớn. Hãy giảm số dòng.');
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i+1] === '"') { field += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else field += ch;
    } else if (ch === delimiter) finishField();
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && s[i+1] === '\n') i++;
      finishRow();
    } else if (closed) throw new Error('Dấu ngoặc kép không hợp lệ. Hãy sao chép lại bảng.');
    else if (ch === '"' && field === '') quoted = true;
    // Excel clipboard TSV có thể chứa dấu ngoặc kép nguyên văn giữa ô (ví dụ mảng JSON).
    // CSV vẫn giữ kiểm tra chặt; ô TSV được bao ngoặc kép vẫn xử lý escape/xuống dòng như cũ.
    else if (ch === '"' && delimiter !== '\t') throw new Error('Dấu ngoặc kép không hợp lệ.');
    else field += ch;
  }
  if (quoted) throw new Error('Ô có dấu ngoặc kép chưa đóng.');
  if (field || row.length || closed) finishRow();
  const columns = (lines.shift() || []).map(value);
  if (!columns.length || columns.some(x => !x) || new Set(columns).size !== columns.length)
    throw new Error('Tên cột trống hoặc trùng. Hãy sao chép cả hàng tiêu đề.');
  return { columns, rows: lines.map((r, i) => {
    if (r.length > columns.length) throw new Error('Dòng ' + (i+2) + ' có nhiều ô hơn tiêu đề.');
    return Object.fromEntries(columns.map((key, j) => [key, r[j] ?? '']));
  }) };
}

export function isoDay(v) {
  const s = value(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/);
  let y, mo, d;
  if (m) [, y, mo, d] = m.map(Number);
  else {
    m = s.match(/^(?:\d{1,2}:\d{2}(?::\d{2})?\s+)?(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
    if (!m) return '';
    [, d, mo, y] = m.map(Number);
  }
  const date = new Date(Date.UTC(y, mo-1, d));
  return y >= 1900 && date.getUTCFullYear() === y && date.getUTCMonth() === mo-1 && date.getUTCDate() === d
    ? [y, String(mo).padStart(2,'0'), String(d).padStart(2,'0')].join('-') : '';
}

const normText = v => value(v).normalize('NFC').replace(/\s+/g,' ').toLocaleLowerCase('vi');
const normNum = v => /^-?\d+(?:[.,]\d+)?$/.test(value(v)) ? String(Number(value(v).replace(',','.'))) : '';
const days = (a,b) => isoDay(a) && isoDay(b) && isoDay(b)>=isoDay(a)
  ? String((Date.parse(isoDay(b))-Date.parse(isoDay(a)))/86400000) : '';
const groups = (rows, key) => {
  const map = new Map();
  for (const row of rows) { const k = value(row[key]); if (k) { if (!map.has(k)) map.set(k, []); map.get(k).push(row); } }
  return map;
};

export function researchInput(raw) {
  const t = readGrid(raw, '\t', MAX_CASES);
  if (!t.columns.includes('patient_code') || !t.columns.includes('ngay_nhap_vien'))
    throw new Error('Cần cột patient_code và ngay_nhap_vien.');
  if (!t.rows.length) throw new Error('Chưa có dòng người bệnh.');
  return t;
}

const fields = [
  ['ngay_sinh','Ngày sinh','patients.birth_date',r=>r.p.birth_date,isoDay],
  ['gioi_tinh','Giới tính','patients.sex',r=>r.p.sex,normText],
  ['dia_chi','Địa chỉ','patients.address',r=>r.p.address,normText],
  ['ngay_nhap_vien','Ngày vào viện','encounters.admission_date',r=>r.e.admission_date,isoDay],
  ['ngay_ra_vien_emr','Ngày ra viện','encounters.discharge_date',r=>r.e.discharge_date,isoDay],
  ['can_nang','Cân nặng vào viện (kg)','encounters.admission_weight_kg',r=>r.e.admission_weight_kg,normNum],
  ['chieu_cao','Chiều cao vào viện (cm)','encounters.admission_height_cm',r=>r.e.admission_height_cm,normNum],
  ['chan_doan','Chẩn đoán (so văn bản, không đánh giá tương đương lâm sàng)','encounters.diagnosis_raw',r=>r.e.diagnosis_raw,normText],
  ['tg_nam_vien','Số ngày điều trị theo EMR','encounters.treatment_duration',r=>r.e.treatment_duration,normNum],
  ['ngay_pt_thuc','Ngày phẫu thuật thực tế','surgery_results.surgery_date',r=>r.s.surgery_date || r.s.surgery_datetime,isoDay],
  ['pp_pt_thuc','Phương pháp phẫu thuật','surgery_results.surgery_method',r=>r.s.surgery_method,normText],
  ['vo_cam_thuc','Phương pháp vô cảm','surgery_results.anesthesia_method',r=>r.s.anesthesia_method,normText],
  ['ngay_nam_vien_truoc_mo','Số ngày lịch trước mổ','tính từ ngày vào và ngày mổ',r=>days(r.e.admission_date,r.s.surgery_date || r.s.surgery_datetime),normNum],
  ['ngay_namvien_truocmo','Số ngày lịch trước mổ (cột bổ sung)','tính từ ngày vào và ngày mổ',r=>days(r.e.admission_date,r.s.surgery_date || r.s.surgery_datetime),normNum],
];
export const unsupported = ['sex','nghe_nghiep','hoc_van','hoc_van_code','dan_toc','dan_toc_code','ngay_pt_du_kien','bmi','tg_pt','chan_doan_code','Phan_loai_chan_doan','Loai_PT_code','loai_pt','vung_pt_code','vung_pt','pp_pt','vo_cam','mat_mau','truyen_mau'];

// Ca không mổ không phải ca phẫu thuật thực tế. Trạng thái chưa rõ không được tự duyệt.
export const isCompletedAdminSurgery = s => normText(s?.status)==='hoàn tất' && value(s?.encounter_match_status)==='matched' && /^(1|true)$/.test(value(s?.is_within_encounter).toLowerCase());
const isCancelledAdminSurgery = s => normText(s?.status)==='không mổ';
const manualSurgeryNotes=['nhiều PT/TT','Không có ca PT/TT hoàn tất','Trạng thái PT/TT chưa xác định'];
export const isAdminFetchIssue = r => r.status==='Thiếu nguồn kho'||(r.status==='Cần kiểm tra đợt/nguồn'&&!manualSurgeryNotes.some(note=>r.note?.includes(note)));
export function compareAdmin(input, patients, encounters, surgeries, choices = {}) {
  const pMap=groups(patients,'patient_code'), eMap=groups(encounters,'patient_code'), sMap=groups(surgeries,'encounter_id');
  const seen=new Set(), duplicates=new Set();
  for (const row of input.rows) {
    const key=value(row.patient_code)+'|'+isoDay(row.ngay_nhap_vien);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  // Một đợt không được dùng làm nguồn cho hai dòng nghiên cứu khác nhau.
  const pickedByRow=new Map(), used=new Map();
  for (const [i,row] of input.rows.entries()) {
    const code=value(row.patient_code), date=isoDay(row.ngay_nhap_vien), choice=choices[i+2]||{};
    const all=eMap.get(code)||[];
    const picked=choice.encounter_id?all.filter(e=>value(e.encounter_id)===choice.encounter_id):all.filter(e=>date&&isoDay(e.admission_date)===date);
    pickedByRow.set(i,picked);
    if(picked.length===1&&value(picked[0].encounter_id)){
      const id=value(picked[0].encounter_id);
      used.set(id,(used.get(id)||0)+1);
    }
  }
  const output=[];
  for (const [i,row] of input.rows.entries()) {
    const code=value(row.patient_code), date=isoDay(row.ngay_nhap_vien), key=code+'|'+date;
    const choice=choices[i+2]||{};
    const picked=pickedByRow.get(i)||[];
    const e=picked.length===1?picked[0]:{};
    const reviewFlag=value(e.needs_manual_review).toLowerCase();
    const issue=!/^[A-Za-z0-9._-]{1,64}$/.test(code)||!date ? 'Khóa Excel không hợp lệ'
      : duplicates.has(key) ? 'Trùng khóa trong Excel'
      : !picked.length ? 'Không tìm thấy đợt đúng ngày vào'
      : picked.length!==1 ? 'Nhiều đợt cùng ngày vào'
      : (used.get(value(e.encounter_id))||0)>1 ? 'Một đợt được chọn cho nhiều dòng Excel'
      : !value(e.encounter_id)||value(e.encounter_id).startsWith('enc_unresolved_')||!/^(|0|false)$/.test(reviewFlag) ? 'Đợt chưa đủ căn cứ xác minh'
      : '';
    const people=pMap.get(code)||[];
    const p=people.length===1?people[0]:{};
    const allSurgeries=(sMap.get(value(e.encounter_id))||[]).filter(s=>value(s.patient_code)===code);
    const candidates=allSurgeries.filter(s=>!isCancelledAdminSurgery(s));
    // Không chọn ca theo ngày mổ Excel (chính ngày này cần kiểm lại).
    const eligible=candidates.filter(isCompletedAdminSurgery);
    const selected=choice.surgery_id?eligible.filter(s=>value(s.surgery_id)===choice.surgery_id):[];
    const s=choice.surgery_id?(selected.length===1?selected[0]:{}):candidates.length===1 && eligible.length===1?eligible[0]:{};
    const ctx={p,e,s};
    for (const [col,label,source,get,normalize] of fields) {
      if (!input.columns.includes(col)) continue;
      const old=value(row[col]), next=issue?'':value(get(ctx));
      const usesS=source.startsWith('surgery_results')||source.startsWith('tính');
      const detail=issue || (source.startsWith('patients')&&people.length!==1?'Thiếu hoặc trùng hồ sơ người bệnh':'')
        || (usesS&&choice.surgery_id&&selected.length!==1?'Ca PT/TT đã chọn không còn hợp lệ':'')
        || (usesS&&!choice.surgery_id&&!candidates.length&&allSurgeries.length?'Không có ca PT/TT hoàn tất (nguồn ghi Không mổ)':'')
        || (usesS&&!choice.surgery_id&&candidates.some(s=>normText(s.status)!=='hoàn tất')?'Trạng thái PT/TT chưa xác định; cần kiểm tra':'')
        || (usesS&&!choice.surgery_id&&candidates.length>1?'Có nhiều PT/TT, cần xác định ca mổ chính':'')
        || (usesS&&candidates.length===1&&eligible.length!==1?'Ca PT/TT chưa ghép chắc chắn':'');
      const a=normalize(old), b=normalize(next);
      const status=detail?'Cần kiểm tra đợt/nguồn':!next?'Thiếu nguồn kho':!b?'Cần kiểm tra định dạng':!old?'Thiếu Excel':!a?'Cần kiểm tra định dạng':a===b?'Khớp với kho':'Sai khác';
      output.push({row:i+2,patient_code:code,admission:date,encounter_id:issue?'':value(e.encounter_id),column:col,label,old,next,source,status,note:detail+(issue==='Đợt chưa đủ căn cứ xác minh'&&reviewFlag?' ('+value(e.needs_manual_review).replace(/encounter_discharge_conflict/g,'Mâu thuẫn ngày ra giữa các nguồn')+')':''),surgery_id:usesS?value(s.surgery_id):''});
    }
  }
  return output;
}

// Chặn công thức CSV độc hại khi người dùng mở bằng Excel; không ghi đè bản gốc.
const csvCell = v => {
  let s=String(v??'');
  if (/^[\s]*[=+\-@]/.test(s)||/^[\t\r\n]/.test(s)) s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
};
export function reportCsv(rows,runId) {
  const keys=['row','patient_code','admission','encounter_id','column','label','old','next','source','status','note','surgery_id'];
  return '\uFEFF'+[...[[...keys,'run_id']],...rows.map(r=>[...keys.map(k=>r[k]),runId])].map(r=>r.map(csvCell).join(',')).join('\r\n');
}

export const decisionKey = r => r.row+'|'+r.column;
export const canApplyAdmin = r => Boolean(r.encounter_id&&r.next&&['Sai khác','Thiếu Excel'].includes(r.status));
export function adminReviewed(input, rows, decisions) {
  const copy=input.rows.map(r=>({...r}));
  for(const r of rows) {
    if(decisions[decisionKey(r)]!=='apply'||!canApplyAdmin(r))continue;
    if(!copy[r.row-2]||!input.columns.includes(r.column)||value(copy[r.row-2][r.column])!==r.old)throw new Error('Dữ liệu gốc đã đổi; đối chiếu lại.');
    const dayCols=['ngay_sinh','ngay_nhap_vien','ngay_ra_vien_emr','ngay_pt_thuc'];
    const day=dayCols.includes(r.column)?isoDay(r.next):'';
    copy[r.row-2][r.column]=day?day.split('-').reverse().join('/'):r.next;
  }
  return copy;
}

// Lập kế hoạch một lần cho tất cả các dòng còn thiếu nguồn; không tự chọn đợt mơ hồ.
// Không lấy lại chỉ vì giá trị Excel khác hoặc chưa duyệt; nhiều ca PT cần chọn thủ công.
export function planAdminMissing(input, rows, encounters, choices={}, surgeries=[], requestedParts=['profile','discharge','surgery']){
 const byRow=new Map();
 for(const r of rows){
   if(!byRow.has(r.row))byRow.set(r.row,[]);
   byRow.get(r.row).push(r);
 }
 const candidates=[], blocked=[], manual=[], local=[];
 const codeCounts=new Map();
 for(const row of input.rows){const c=value(row.patient_code);codeCounts.set(c,(codeCounts.get(c)||0)+1);}
 for(const [i,row] of input.rows.entries()){
   const n=i+2, list=byRow.get(n)||[], code=value(row.patient_code),date=isoDay(row.ngay_nhap_vien);
   const missing=list.some(isAdminFetchIssue);
   const needsChoice=list.some(r=>r.status==='Cần kiểm tra đợt/nguồn');
   if(!missing){if(needsChoice)manual.push(n);continue;}
   if(!/^[A-Za-z0-9._-]{1,64}$/.test(code)||!date||codeCounts.get(code)!==1){blocked.push(n);continue;}
   const id=choices[n]?.encounter_id;
   const matches=encounters.filter(e=>value(e.patient_code)===code&&(id?value(e.encounter_id)===id:isoDay(e.admission_date)===date));
   const e=matches.length===1?matches[0]:null;
   if(!e?.encounter_id||e.encounter_id.startsWith('enc_unresolved_')||!isoDay(e.admission_date)||list.some(r=>r.note?.startsWith('Một đợt được chọn cho nhiều dòng Excel'))){blocked.push(n);continue;}
   // Cờ QA hoặc nguồn đã thu thập không phải lý do để tự đọc lại EMR.
   const flags=value(e.needs_manual_review);
   const have=new Set(value(e.source_status).split('+'));
   if(flags&&!/^(0|false)$/i.test(flags)){local.push(n);continue;}
   const known=p=>have.has('hchanh_'+p)||(p==='surgery'&&surgeries.some(s=>value(s.patient_code)===code));
   const fieldPart=r=>r.source?.startsWith('surgery_results')||r.source?.startsWith('tính')?'surgery':r.source?.startsWith('patients')||['ngay_nhap_vien','can_nang','chieu_cao'].includes(r.column)?'profile':'discharge';
   const need=new Set(list.filter(isAdminFetchIssue).map(fieldPart));
   // Lô tự động chỉ đọc nhóm còn thiếu; nếu chọn nhiều nhóm, mọi nhóm đã chọn
   // phải chưa có nguồn. Người dùng có thể chọn riêng một nhóm hoặc refresh tay.
   if(!requestedParts.length||!requestedParts.some(p=>need.has(p))||requestedParts.some(known)){local.push(n);continue;}
   candidates.push({row:n,patient_code:code,encounter_id:e.encounter_id});
 }
 const counts=new Map();for(const c of candidates)counts.set(c.encounter_id,(counts.get(c.encounter_id)||0)+1);
 return {targets:candidates.filter(c=>counts.get(c.encounter_id)===1),blocked:[...blocked,...candidates.filter(c=>counts.get(c.encounter_id)>1).map(c=>c.row)],manual,local};
}
