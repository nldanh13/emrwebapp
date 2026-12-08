'use strict';
const fs=require('fs');
const path=require('path');
const {readCsvFileRows}=require('./csv_reader');
const {isoDateTime,isoDate,buildEncounterId}=require('./encounter_context');
const {createHash}=require('crypto');
const {researchHchanhMeta}=require('./research_source');
const FIELDS={
 patients:['patient_code','birth_date','sex','address'],
 encounters:['patient_code','encounter_id','research_code','source_status','admission_date','discharge_date','needs_manual_review','admission_weight_kg','admission_height_cm','diagnosis_raw','treatment_duration'],
 surgeries:['surgery_id','surgery_name','status','patient_code','encounter_id','encounter_match_status','is_within_encounter','surgery_date','surgery_datetime','surgery_method','anesthesia_method'],
};
const FILES={patients:'patients.csv',encounters:'encounters.csv',surgeries:'surgery_results.csv'};
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
function validateAdminCodes(values){
 if(!Array.isArray(values)||!values.length||values.length>200||values.some(v=>typeof v!=='string'||!/^[A-Za-z0-9._-]{1,64}$/.test(v))) fail('Cần danh sách từ 1 đến 200 Mã BN hợp lệ.');
 return new Set(values);
}
function snapshot(dir){
 return [...Object.values(FILES),'normalize_state.json','manifest.json'].map(name=>{
   const p=path.join(dir,name);
   if(!fs.existsSync(p)) fail('Kho thiếu bảng hoặc trạng thái chuẩn hóa. Hãy chuẩn hóa trước.',409);
   const s=fs.statSync(p);
   if(!s.isFile()||s.size>16*1024*1024) fail('Bảng kho quá lớn hoặc không hợp lệ để đối chiếu theo lô.',409);
   return [name,s.size,s.mtimeMs,s.ctimeMs,s.ino].join('|');
 }).join('\n');
}
function readAdminSources(dir,codes){
 const start=snapshot(dir), result={};let payloadSize=0;
 for(const [table,cols] of Object.entries(FIELDS)){
   const rows=[];
   let headerSeen=false;
   readCsvFileRows(path.join(dir,FILES[table]),Number.MAX_SAFE_INTEGER,{
     onHeader(header){headerSeen=true;if(cols.some(c=>!header.includes(c))) fail('Bảng kho thiếu cột cần thiết. Hãy chuẩn hóa lại.',409);},
     onRow(row){
       if(!codes.has(String(row.patient_code||'').trim()))return;
       const selected=Object.fromEntries(cols.map(c=>[c,row[c]??'']));
       payloadSize+=JSON.stringify(selected).length;
       if(rows.length>=5000||payloadSize>4*1024*1024)fail('Có quá nhiều kết quả. Hãy chia danh sách thành lô nhỏ hơn.',409);
       rows.push(selected);
     },
   });
   if(!headerSeen)fail('Bảng kho không có tiêu đề. Hãy chuẩn hóa lại.',409);
   result[table]=rows;
 }
 if(snapshot(dir)!==start)fail('Kho thay đổi trong lúc đọc. Hãy đối chiếu lại sau khi chuẩn hóa.',409);
 return {...result,source_version:createHash('sha256').update(start).digest('hex')};
}
// Chỉ nhận khóa đã chọn; không tự mở rộng ra các đợt khác của cùng Mã BN.
const ADMIN_PARTS=['profile','discharge','surgery'];
function validateAdminFetch(body){
 const targets=body?.adminTargets, parts=body?.parts, allMissing=body?.allMissing===true;
 const limit=allMissing?200:10;
 if(!Array.isArray(targets)||!targets.length||targets.length>limit||!Array.isArray(parts)||!parts.length||parts.some(p=>!ADMIN_PARTS.includes(p)))fail('Chỉ nhận từ 1 đến '+limit+' đợt và các nhóm Hồ sơ nền/Ra viện/Phẫu thuật.');
 const keys=new Set(), codes=new Set();
 for(const t of targets){
   if(!t||typeof t.patient_code!=='string'||!/^[A-Za-z0-9._-]{1,64}$/.test(t.patient_code)||typeof t.encounter_id!=='string'||!t.encounter_id||t.encounter_id.length>200||t.encounter_id.startsWith('enc_unresolved_')||keys.has(t.encounter_id))fail('Danh sách đợt không hợp lệ hoặc trùng. Hãy chọn lại đợt.');
   if(codes.has(t.patient_code))fail('Mỗi lô chỉ chọn một đợt của mỗi Mã BN. Lấy từng đợt riêng để tránh nhầm phiên.');
   keys.add(t.encounter_id);codes.add(t.patient_code);
 }
 return {targets,parts:[...new Set(parts)],codes:[...new Set(targets.map(t=>t.patient_code))],allMissing};
}
function selectAdminFetchCases(targets,encounters,sourceRows,runId){
 const out=[],used=new Set();
 for(const t of targets){
   const found=encounters.filter(e=>e.patient_code===t.patient_code&&e.encounter_id===t.encounter_id);
   if(found.length!==1)fail('Đợt đã chọn không còn duy nhất trong kho. Hãy đối chiếu lại.',409);
   const e=found[0], stamp=isoDateTime(e.admission_date)||isoDate(e.admission_date);
   if(!stamp)fail('Đợt thiếu thời điểm vào. Hãy quét lại danh sách.',409);
   const matches=sourceRows.filter(r=>{
     const m=researchHchanhMeta(r,runId);
     const identity=m.source_key===e.encounter_id||buildEncounterId(r,runId)===e.encounter_id
       ||(Boolean(e.research_code)&&m.research_code===e.research_code);
     return identity&&m.ma_bn===t.patient_code&&(isoDateTime(m.admission_raw)||isoDate(m.admission_raw))===stamp;
   });
   if(matches.length!==1)fail('Không xác định duy nhất dòng nguồn của đợt. Hãy quét hoặc xác minh thủ công.',409);
   const key=researchHchanhMeta(matches[0],runId).source_key;
   if(!key||used.has(key))fail('Khóa dòng nguồn trùng hoặc thiếu. Không gửi yêu cầu EMR.',409);
   used.add(key);out.push({code:t.patient_code,rows:matches});
 }
 return out;
}
// Chế độ toàn bộ: kiểm tra từng khóa, giữ ca đủ căn cứ và trả lại ca bị loại.
function planAdminFetchCases(targets,encounters,sourceRows,runId,{parts=[],surgeries=[],progress={}}={}){
 const candidates=[], rejected=[];
 for(const t of targets){
   try{
     const [c]=selectAdminFetchCases([t],encounters,sourceRows,runId);
     const key=researchHchanhMeta(c.rows[0],runId).source_key;
     const enc=encounters.find(e=>e.patient_code===t.patient_code&&e.encounter_id===t.encounter_id);
     const flags=String(enc?.needs_manual_review||'').trim();
     if(flags&&!/^(0|false)$/i.test(flags))fail('Đợt còn cờ cần xác minh; xử lý kho trước khi đọc lại EMR.',409);
     const have=new Set(String(enc?.source_status||'').split('+'));
     const entry=progress[key]||{};
     if(parts.some(p=>have.has('hchanh_'+p)||(p==='surgery'&&surgeries.some(s=>s.patient_code===t.patient_code))||entry.file_status?.[p]||(Array.isArray(entry.files)&&entry.files.includes(p))))fail('Nhóm được chọn đã có nguồn hoặc đã từng thu thập; kiểm tra tại kho hoặc lấy lại thủ công có chủ đích.',409);
     candidates.push({target:t,c,key});
   }catch(err){
     if(err.status!==409)throw err;
     rejected.push({encounter_id:t.encounter_id,reason:err.message});
   }
 }
 const counts=new Map();
 for(const c of candidates)counts.set(c.key,(counts.get(c.key)||0)+1);
 const cases=[];
 for(const c of candidates){
   if(counts.get(c.key)>1)rejected.push({encounter_id:c.target.encounter_id,reason:'Khóa dòng nguồn trùng; cần xác minh.'});
   else cases.push(c.c);
 }
 return {cases,rejected};
}
module.exports={validateAdminCodes,readAdminSources,FIELDS,validateAdminFetch,selectAdminFetchCases,planAdminFetchCases};
