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
     for(const rows of Object.values(data)){
       expect(rows).toHaveLength(1);
       expect(rows[0].patient_code).toBe('FAKE001');
       expect(rows[0]).not.toHaveProperty('citizen_id');
     }
     writeFileSync(path.join(dir,'encounters.csv'),'patient_code\nFAKE001');
     expect(()=>readAdminSources(dir,validateAdminCodes(['FAKE001']))).toThrow();
   }finally{rmSync(dir,{recursive:true,force:true});}
 });
});
