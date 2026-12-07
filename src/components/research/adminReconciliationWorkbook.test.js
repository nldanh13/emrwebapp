// @vitest-environment node
import {describe,it,expect} from 'vitest';
import {researchInput,compareAdmin} from './adminReconciliation.js';
import {reviewedWorkbook} from './adminReconciliationWorkbook.js';
function entries(bytes){
 const view=new DataView(bytes.buffer),out={};let p=0;
 while(view.getUint32(p,true)===0x04034b50){
   const n=view.getUint16(p+26,true),x=view.getUint16(p+28,true),size=view.getUint32(p+18,true);
   const name=new TextDecoder().decode(bytes.slice(p+30,p+30+n));
   const start=p+30+n+x;
   out[name]=new TextDecoder().decode(bytes.slice(start,start+size));p=start+size;
 }
 expect(view.getUint32(p,true)).toBe(0x02014b50);
 expect(view.getUint32(bytes.length-22,true)).toBe(0x06054b50);
 return out;
}
describe('Excel bản rà soát',()=>{
 it('xuất ZIP XLSX có 3 sheet, toàn bộ cột, ô đã duyệt, bản gốc và ô công thức dưới dạng văn bản',()=>{
   const input=researchInput('patient_code\tngay_nhap_vien\tcan_nang\thads_1\tghi_chu\n001\t12/05/2026\t65\t2\t=1+1 & <x>');
   const rows=compareAdmin(input,[],[{patient_code:'001',encounter_id:'fake',admission_date:'2026-05-12',needs_manual_review:'',admission_weight_kg:'67'}],[]);
   const z=entries(reviewedWorkbook(input,rows,{'2|can_nang':'apply'},{runId:'fake_run'}));
   expect(z['[Content_Types].xml']).toContain('worksheet+xml');
   expect(z['xl/workbook.xml']).toContain('Du lieu da ra soat');
   expect(z['xl/worksheets/sheet1.xml']).toContain('>67</t>');
   expect(z['xl/worksheets/sheet1.xml']).toContain('>001</t>');
   expect(z['xl/worksheets/sheet1.xml']).toContain('=1+1 &amp; &lt;x&gt;');
   expect(z['xl/worksheets/sheet1.xml']).not.toContain('<f>');
   expect(z['xl/worksheets/sheet2.xml']).toContain('>65</t>');
   expect(z['xl/worksheets/sheet3.xml']).toContain('Dùng giá trị kho');
   expect(input.rows[0].can_nang).toBe('65');
 });
});
