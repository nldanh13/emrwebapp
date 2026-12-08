import { describe,it,expect } from 'vitest';
import { readGrid,researchInput,isoDay,compareAdmin,reportCsv,adminReviewed,decisionKey,planAdminMissing } from './adminReconciliation.js';
const input=researchInput('patient_code\tngay_nhap_vien\tngay_sinh\tcan_nang\tngay_pt_thuc\nFAKE001\t12/05/2026\t01/01/1980\t65\t14/05/2026');
const p=[{patient_code:'FAKE001',birth_date:'1980-01-01'}];
const e={patient_code:'FAKE001',encounter_id:'fake_enc',admission_date:'2026-05-12 08:30',needs_manual_review:'',admission_weight_kg:'67'};
const s={status:'Hoàn tất',patient_code:'FAKE001',encounter_id:'fake_enc',encounter_match_status:'matched',is_within_encounter:'1',surgery_date:'2026-05-15'};
const result=(rows,col)=>rows.find(r=>r.column===col);
describe('đối chiếu hành chánh',()=>{
 it('đọc CSV/TSV có dấu phân cách và xuống dòng trong ô',()=>{
   expect(readGrid('a,b\r\n"x,y","a\nb"',',').rows[0]).toEqual({a:'x,y',b:'a\nb'});
   expect(()=>readGrid('a,a\n1,2',',')).toThrow();
   expect(()=>readGrid('a,b\n"x',',')).toThrow();
 });
 it('dán Excel TSV có mảng JSON và dấu ngoặc kép nguyên văn không làm lệch cột/đợt',()=>{
   const data=researchInput('patient_code\tngay_nhap_vien\tnguyen_nhan\tcan_nang\tngay_pt_thuc\r\nFAKE001\t12/05/2026\t["Mục A","Mục B"]\t65\t14/05/2026\r\nFAKE002\t13/05/2026\tGhi chú "mẫu giả"\t70\t15/05/2026');
   expect(data.rows).toEqual([
     {patient_code:'FAKE001',ngay_nhap_vien:'12/05/2026',nguyen_nhan:'["Mục A","Mục B"]',can_nang:'65',ngay_pt_thuc:'14/05/2026'},
     {patient_code:'FAKE002',ngay_nhap_vien:'13/05/2026',nguyen_nhan:'Ghi chú "mẫu giả"',can_nang:'70',ngay_pt_thuc:'15/05/2026'},
   ]);
   expect(result(compareAdmin(data,p,[e],[s]),'can_nang').status).toBe('Sai khác');
 });
 it('vẫn đọc ô TSV bao ngoặc có tab, xuống dòng và dấu kép escape; CSV lỗi vẫn bị từ chối',()=>{
   expect(readGrid('a\tb\tc\n1\t"một\t""hai""\nba"\t3').rows[0]).toEqual({a:'1',b:'một\t"hai"\nba',c:'3'});
   expect(()=>readGrid('a,b\nx"y,2',',')).toThrow();
   expect(()=>readGrid('a\tb\n"x\t2')).toThrow();
 });
 it('ngày hợp lệ, không tự sửa ngày sai',()=>{
   expect(isoDay('29/02/2024')).toBe('2024-02-29');
   expect(isoDay('31/02/2026')).toBe('');
   expect(isoDay('08:30 12/05/2026')).toBe('2026-05-12');
 });
 it('đúng Mã BN và ngày vào, so từng biến, không sửa nguồn',()=>{
   const rows=compareAdmin(input,p,[e],[s]);
   expect(result(rows,'ngay_sinh').status).toBe('Khớp với kho');
   expect(result(rows,'can_nang').status).toBe('Sai khác');
   expect(result(rows,'ngay_pt_thuc').next).toBe('2026-05-15');
   expect(input.rows[0].can_nang).toBe('65');
 });
 it('không chọn đợt khác ngày, trùng ngày, hoặc đợt cần duyệt',()=>{
   for(const encounters of [[{...e,admission_date:'2026-05-11'}],[e,{...e,encounter_id:'other'}],[{...e,needs_manual_review:'1'}]]) {
     const r=compareAdmin(input,p,encounters,[s]);
     expect(r.every(x=>x.status==='Cần kiểm tra đợt/nguồn'&&!x.next)).toBe(true);
   }
 });
 it('không tự chọn ca mổ khi nhiều ca hoặc khác bệnh nhân',()=>{
   const a=compareAdmin(input,p,[e],[s,{...s,surgery_date:'2026-05-14'}]);
   expect(result(a,'ngay_pt_thuc').status).toBe('Cần kiểm tra đợt/nguồn');
   const b=compareAdmin(input,p,[e],[{...s,patient_code:'FAKE002'}]);
   expect(result(b,'ngay_pt_thuc').status).toBe('Thiếu nguồn kho');
 });
 it('phân biệt thiếu nguồn và không biến ô trống thành khớp',()=>{
   const r=compareAdmin(input,[],[e],[]);
   expect(result(r,'ngay_sinh').status).toBe('Cần kiểm tra đợt/nguồn');
   expect(result(r,'ngay_pt_thuc').status).toBe('Thiếu nguồn kho');
 });
 it('chặn công thức CSV',()=>expect(reportCsv([{old:'=1+1'}],'run-fake')).toContain("\"'=1+1\""));
});

describe('chọn đợt, ca mổ và duyệt',()=>{
 it('chỉ dùng ca mổ đã ghép đúng đợt; không tự chọn nhiều ca',()=>{
   const a={...s,surgery_id:'fake_s1'},b={...s,surgery_id:'fake_s2',surgery_date:'2026-05-16'};
   const rows=compareAdmin(input,p,[e],[a,b],{2:{encounter_id:e.encounter_id,surgery_id:b.surgery_id}});
   expect(result(rows,'ngay_pt_thuc').next).toBe('2026-05-16');
   const bad=compareAdmin(input,p,[e],[a,{...b,patient_code:'OTHER'}],{2:{encounter_id:e.encounter_id,surgery_id:b.surgery_id}});
   expect(result(bad,'ngay_pt_thuc').status).toBe('Cần kiểm tra đợt/nguồn');
   expect(compareAdmin(input,p,[{...e,needs_manual_review:'review'}],[a],{2:{encounter_id:e.encounter_id}}).every(r=>!r.next)).toBe(true);
 });
 it('chỉ sửa ô được duyệt, giữ nguyên dữ liệu không đối chiếu và bản gốc',()=>{
   const data=researchInput('patient_code\tngay_nhap_vien\tcan_nang\thads_1\nFAKE001\t12/05/2026\t65\t2');
   const rows=compareAdmin(data,p,[e],[]);
   const reviewed=adminReviewed(data,rows,{[decisionKey(result(rows,'can_nang'))]:'apply'});
   expect(reviewed[0]).toMatchObject({can_nang:'67',hads_1:'2'});
   expect(data.rows[0].can_nang).toBe('65');
   const blocked=compareAdmin(data,p,[{...e,needs_manual_review:'review'}],[]);
   expect(adminReviewed(data,blocked,{'2|can_nang':'apply'})[0].can_nang).toBe('65');
 });
});

it('không dùng cùng đợt cho hai dòng Excel hoặc chấp nhận ngày nguồn không hợp lệ',()=>{
 const two=researchInput('patient_code\tngay_nhap_vien\tcan_nang\nFAKE001\t12/05/2026\t65\nFAKE001\t13/05/2026\t66');
 expect(compareAdmin(two,p,[e],[],{3:{encounter_id:e.encounter_id}}).every(r=>r.status==='Cần kiểm tra đợt/nguồn')).toBe(true);
 const one=researchInput('patient_code\tngay_nhap_vien\tngay_ra_vien_emr\nFAKE001\t12/05/2026\t');
 expect(result(compareAdmin(one,p,[{...e,discharge_date:'31/02/2026'}],[]),'ngay_ra_vien_emr').status).toBe('Cần kiểm tra định dạng');
});

it('lập danh sách toàn bộ ca thiếu, không chọn ca chỉ sai khác hoặc chưa xác định đợt',()=>{
 const data=researchInput('patient_code\tngay_nhap_vien\tcan_nang\nF1\t12/05/2026\t60\nF2\t12/05/2026\t60\nF3\t12/05/2026\t60\nF4\t12/05/2026\t60');
 const enc=[{patient_code:'F1',encounter_id:'enc1',admission_date:'2026-05-12'},{patient_code:'F2',encounter_id:'enc2',admission_date:'2026-05-12',admission_weight_kg:'61'},{patient_code:'F4',encounter_id:'enc_unresolved_4',admission_date:'2026-05-12'}];
 const rows=compareAdmin(data,[],enc,[]);
 const plan=planAdminMissing(data,rows,enc);
 expect(plan.targets.map(t=>t.patient_code)).toEqual(['F1']);
 expect(plan.blocked).toEqual([4,5]);
});

describe('chỉ đối chiếu phẫu thuật thực tế đã hoàn tất',()=>{
 it('không để bản ghi Không mổ làm mơ hồ một ca Hoàn tất',()=>{
   const done={...s,surgery_id:'done'},cancelled={...s,surgery_id:'cancel',status:'Không mổ',surgery_date:'2026-05-14'};
   const r=compareAdmin(input,p,[e],[done,cancelled]);
   expect(result(r,'ngay_pt_thuc').next).toBe(done.surgery_date);
   expect(result(r,'ngay_pt_thuc').surgery_id).toBe('done');
   const chosen=compareAdmin(input,p,[e],[done,cancelled],{2:{encounter_id:e.encounter_id,surgery_id:'cancel'}});
   expect(result(chosen,'ngay_pt_thuc').status).toBe('Cần kiểm tra đợt/nguồn');
   expect(result(chosen,'ngay_pt_thuc').next).toBe('');
 });
 it('không tự xác nhận hoặc tự lấy lại chỉ vì Không mổ/trạng thái chưa rõ',()=>{
   const only=researchInput('patient_code\tngay_nhap_vien\tngay_pt_thuc\nFAKE001\t12/05/2026\t14/05/2026');
   for(const status of ['Không mổ','','Chờ hoàn tất']){
     const r=compareAdmin(only,p,[e],[{...s,status}]);
     expect(result(r,'ngay_pt_thuc').status).toBe('Cần kiểm tra đợt/nguồn');
     expect(result(r,'ngay_pt_thuc').next).toBe('');
     expect(planAdminMissing(only,r,[e]).targets).toHaveLength(0);
   }
 });
 it('không tự chọn nếu còn một ca khác chưa xác định trạng thái',()=>{
   const r=compareAdmin(input,p,[e],[{...s,surgery_id:'done'},{...s,surgery_id:'unknown',status:''}]);
   expect(result(r,'ngay_pt_thuc').status).toBe('Cần kiểm tra đợt/nguồn');
   expect(result(r,'ngay_pt_thuc').next).toBe('');
 });
});
it('không tự lấy lại ca đã có profile thiếu sinh hiệu, ca còn QA, hoặc nhóm phẫu thuật đã có nguồn',()=>{
 const data=researchInput('patient_code\tngay_nhap_vien\tcan_nang\tngay_pt_thuc\nFAKE001\t12/05/2026\t65\t15/05/2026');
 const got={...e,source_status:'initial+hchanh_profile+hchanh_discharge',admission_weight_kg:''};
 const r=compareAdmin(data,p,[got],[s]);
 expect(planAdminMissing(data,r,[got],{},[s]).targets).toHaveLength(0);
 expect(planAdminMissing(data,r,[got],{},[s]).local).toEqual([2]);
 expect(planAdminMissing(data,r,[got],{},[s],['profile']).targets).toHaveLength(0);
 const reviewed={...e,needs_manual_review:'encounter_discharge_conflict'};
 expect(planAdminMissing(data,compareAdmin(data,p,[reviewed],[]),[reviewed]).local).toEqual([2]);
 const noSurg=compareAdmin(data,p,[got],[]);
 expect(planAdminMissing(data,noSurg,[got],{},[],['surgery']).targets).toHaveLength(1);
});
