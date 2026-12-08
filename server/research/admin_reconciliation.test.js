// @vitest-environment node
import { describe,it,expect } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {validateAdminCodes,readAdminSources,FIELDS}=require('./admin_reconciliation');
describe('nguồn đối chiếu giới hạn',()=>{
 it('không chấp nhận mã sai hoặc quá 200',()=>{
   expect(()=>validateAdminCodes(['../bad'])).toThrow();
   expect(()=>validateAdminCodes(Array(201).fill('FAKE001'))).toThrow();
   expect([...validateAdminCodes(['FAKE001','FAKE001'])]).toEqual(['FAKE001']);
 });
 it('chỉ trả mã yêu cầu và trường cho phép; thiếu file/cột phải lỗi',()=>{
   const dir=mkdtempSync(path.join(tmpdir(),'admin-reconcile-'));
   try{
     writeFileSync(path.join(dir,'manifest.json'),'{}');
     writeFileSync(path.join(dir,'normalize_state.json'),'{}');
     const files={patients:'patients.csv',encounters:'encounters.csv',surgeries:'surgery_results.csv'};
     for(const [table,cols] of Object.entries(FIELDS)){
       const row=code=>cols.map(c=>c==='patient_code'?code:'').concat('fake-sensitive').join(',');
       writeFileSync(path.join(dir,files[table]),[cols.concat('citizen_id').join(','),row('FAKE001'),row('FAKE002')].join('\n'));
     }
     const data=readAdminSources(dir,validateAdminCodes(['FAKE001']));
     expect(data.source_version).toMatch(/^[a-f0-9]{64}$/);
     for(const rows of [data.patients,data.encounters,data.surgeries]){
       expect(rows).toHaveLength(1);
       expect(rows[0].patient_code).toBe('FAKE001');
       expect(rows[0]).not.toHaveProperty('citizen_id');
     }
     writeFileSync(path.join(dir,'encounters.csv'),'patient_code\nFAKE001');
     expect(()=>readAdminSources(dir,validateAdminCodes(['FAKE001']))).toThrow();
   }finally{rmSync(dir,{recursive:true,force:true});}
 });
});

describe('quyền truy cập route đối chiếu',()=>{
 it('từ chối vai trò thấp, sai workspace; chỉ cho đúng quyền và workspace qua middleware',()=>{
   const {authorizeRequest,requiredRoleForRequest}=require('../services/authz');
   const call=(auth,sid,route='/research/archive/admin-reconciliation')=>{
     let status=0, code='', passed=false;
     const req={method:'POST',path:route,auth,query:{},get:key=>key==='x-session-id'?sid:undefined};
     const res={status:n=>{status=n;return res;},json:body=>{code=body.code;return res;}};
     expect(requiredRoleForRequest(req)).toBe('supervisor');
     authorizeRequest(req,res,()=>{passed=true;});
     return {status,code,passed};
   };
   expect(call(null,'allowed')).toMatchObject({status:403,code:'ROLE_FORBIDDEN',passed:false});
   expect(call({role:'researcher',sessions:['allowed']},'allowed')).toMatchObject({status:403,code:'ROLE_FORBIDDEN',passed:false});
   expect(call({role:'supervisor',sessions:['allowed']},'other')).toMatchObject({status:403,code:'SESSION_FORBIDDEN',passed:false});
   expect(call({role:'supervisor',sessions:['allowed']},'allowed').passed).toBe(true);
   const fetchRoute='/research/archive/admin-reconciliation/collect';
   expect(call({role:'researcher',sessions:['allowed']},'allowed',fetchRoute).passed).toBe(false);
   expect(call({role:'supervisor',sessions:['allowed']},'other',fetchRoute).passed).toBe(false);
   expect(call({role:'supervisor',sessions:['allowed']},'allowed',fetchRoute).passed).toBe(true);
 });
});

describe('chọn đợt lấy bổ sung',()=>{
 it('chỉ chọn dòng nguồn đúng BN + Mã NC + thời điểm vào, không mở rộng sang đợt khác',()=>{
   const {validateAdminFetch,selectAdminFetchCases}=require('./admin_reconciliation');
   const targets=[{patient_code:'FAKE001',encounter_id:'enc_fake'}];
   const input=validateAdminFetch({adminTargets:targets,parts:['profile','surgery']});
   expect(input.codes).toEqual(['FAKE001']);
   const e={...targets[0],research_code:'NCFAKE',admission_date:'2026-05-12 08:00'};
   const raw={'Mã BN':'FAKE001','Mã NC':'NCFAKE','Research key':'fake_key','Ngày vào viện':'08:00 12/05/2026'};
   expect(selectAdminFetchCases(targets,[e],[raw,{...raw,'Mã NC':'other'}],'fake')[0].rows).toEqual([raw]);
   expect(()=>selectAdminFetchCases(targets,[e],[raw,raw],'fake')).toThrow();
   expect(()=>selectAdminFetchCases(targets,[e],[{...raw,'Mã BN':'OTHER'}],'fake')).toThrow();
   expect(()=>validateAdminFetch({adminTargets:targets,parts:['xn']})).toThrow();
   expect(()=>validateAdminFetch({adminTargets:[targets[0],{...targets[0],encounter_id:'another'}],parts:['profile']})).toThrow();
   const stable={...raw,encounter_id:'enc_fake','Mã NC':''};
   expect(selectAdminFetchCases(targets,[{...e,research_code:''}],[stable],'fake')[0].rows).toEqual([stable]);
   expect(()=>validateAdminFetch({adminTargets:[{...targets[0],encounter_id:'enc_unresolved_fake'}],parts:['profile']})).toThrow();
 });
});

describe('lấy toàn bộ đợt thiếu',()=>{
 it('chỉ mở rộng tổng số đợt theo yêu cầu rõ, tối đa 200, không nới nhóm hoặc khóa',()=>{
   const {validateAdminFetch}=require('./admin_reconciliation');
   const targets=Array.from({length:200},(_,i)=>({patient_code:'F'+i,encounter_id:'enc_f'+i}));
   expect(()=>validateAdminFetch({adminTargets:targets,parts:['profile']})).toThrow();
   expect(validateAdminFetch({adminTargets:targets,parts:['profile'],allMissing:true}).targets).toHaveLength(200);
   expect(()=>validateAdminFetch({adminTargets:[...targets,{patient_code:'F200',encounter_id:'enc_f200'}],parts:['profile'],allMissing:true})).toThrow();
   expect(()=>validateAdminFetch({adminTargets:targets,parts:['xn'],allMissing:true})).toThrow();
 });
 it('bỏ riêng nguồn mơ hồ, không mở rộng sang đợt khác',()=>{
   const {planAdminFetchCases}=require('./admin_reconciliation');
   const targets=[{patient_code:'FAKE1',encounter_id:'enc_1'},{patient_code:'FAKE2',encounter_id:'enc_2'}];
   const es=targets.map(t=>({...t,admission_date:'2026-05-12 08:00'}));
   const raw={'Mã BN':'FAKE1',encounter_id:'enc_1','Ngày vào viện':'08:00 12/05/2026'};
   const r=planAdminFetchCases(targets,es,[raw],'fake');
   expect(r.cases.map(c=>c.code)).toEqual(['FAKE1']);
   expect(r.rejected.map(c=>c.encounter_id)).toEqual(['enc_2']);
 });
});

it('server không tự lấy lại nhóm đã thu thập hoặc đợt còn cảnh báo',()=>{
 const {planAdminFetchCases}=require('./admin_reconciliation');
 const t={patient_code:'FAKE001',encounter_id:'enc_fake'};
 const e={...t,research_code:'NCFAKE',admission_date:'2026-05-12 08:00'};
 const raw={'Mã BN':'FAKE001','Mã NC':'NCFAKE','Research key':'fake_key','Ngày vào viện':'08:00 12/05/2026'};
 const plan=(enc,opts)=>planAdminFetchCases([t],[enc],[raw],'fake',opts);
 expect(plan({...e,source_status:'initial+hchanh_profile'},{parts:['profile']}).cases).toHaveLength(0);
 expect(plan({...e,needs_manual_review:'encounter_discharge_conflict'},{parts:['surgery']}).cases).toHaveLength(0);
 expect(plan(e,{parts:['surgery'],progress:{fake_key:{files:['surgery']}}}).cases).toHaveLength(0);
 expect(plan(e,{parts:['surgery'],surgeries:[{patient_code:'FAKE001'}]}).cases).toHaveLength(0);
 expect(plan({...e,source_status:'initial+hchanh_profile'},{parts:['surgery']}).cases).toHaveLength(1);
});
