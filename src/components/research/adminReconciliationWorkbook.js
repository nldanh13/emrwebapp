// XLSX tối giản, không phụ thuộc mạng/thư viện ngoài. Ô inline string không thực thi công thức.
import { adminReviewed,canApplyAdmin,decisionKey } from './adminReconciliation.js';
const encoder=new TextEncoder();
const xmlHead='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relns='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg='http://schemas.openxmlformats.org/package/2006/relationships';
const mime='http://schemas.openxmlformats.org/package/2006/content-types';
const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'\uFFFD').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;').replace(/\r/g,'&#13;');
const col=n=>{let out='';while(n>0){n--;out=String.fromCharCode(65+n%26)+out;n=Math.floor(n/26);}return out;};
function sheet(rows){
 if(rows.length>1048576||rows.some(r=>r.length>16384||r.some(v=>String(v??'').length>32767)))throw new Error('Ô hoặc bảng vượt giới hạn Excel.');
 return xmlHead+'<worksheet xmlns="'+ns+'"><sheetData>'+rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>'<c r="'+col(j+1)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
}
function crc32(bytes){
 let c=0xffffffff;
 for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}
 return (c^0xffffffff)>>>0;
}
function zip(entries){
 const chunks=[],central=[];let offset=0,centralLen=0;
 for(const [name,content] of entries){
   const n=encoder.encode(name),b=encoder.encode(content),crc=crc32(b);
   const l=new Uint8Array(30+n.length),lv=new DataView(l.buffer);
   lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(12,33,true);lv.setUint32(14,crc,true);lv.setUint32(18,b.length,true);lv.setUint32(22,b.length,true);lv.setUint16(26,n.length,true);l.set(n,30);
   const c=new Uint8Array(46+n.length),cv=new DataView(c.buffer);
   cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(14,33,true);cv.setUint32(16,crc,true);cv.setUint32(20,b.length,true);cv.setUint32(24,b.length,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);c.set(n,46);
   chunks.push(l,b);central.push(c);offset+=l.length+b.length;centralLen+=c.length;
   if(offset+centralLen>64*1024*1024)throw new Error('File Excel vượt giới hạn 64 MiB. Hãy chia bảng.');
 }
 const end=new Uint8Array(22),ev=new DataView(end.buffer);
 ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);ev.setUint32(12,centralLen,true);ev.setUint32(16,offset,true);
 const out=new Uint8Array(offset+centralLen+22);let pos=0;
 for(const c of [...chunks,...central,end]){out.set(c,pos);pos+=c.length;}
 return out;
}
export function reviewedWorkbook(input,report,decisions,meta={}){
 const reviewed=adminReviewed(input,report,decisions);
 const table=rows=>[input.columns,...rows.map(r=>input.columns.map(c=>r[c]??''))];
 const keys=['row','patient_code','admission','encounter_id','surgery_id','column','label','old','next','source','status','note'];
 const audit=[[...keys,'Quyet dinh','Run','Thoi diem doi chieu'],...report.map(r=>[...keys.map(k=>r[k]??''),decisions[decisionKey(r)]==='apply'&&canApplyAdmin(r)?'Dùng giá trị kho':decisions[decisionKey(r)]==='keep'?'Giữ Excel':'Chưa duyệt',meta.runId||'',meta.at||''])];
 const sheets=[['Du lieu da ra soat',table(reviewed)],['Du lieu goc',table(input.rows)],['Nhat ky doi chieu',audit]];
 const types=xmlHead+'<Types xmlns="'+mime+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>';
 const root=xmlHead+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+relns+'/officeDocument" Target="xl/workbook.xml"/></Relationships>';
 const wb=xmlHead+'<workbook xmlns="'+ns+'" xmlns:r="'+relns+'"><sheets>'+sheets.map(([name],i)=>'<sheet name="'+xml(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>';
 const rel=xmlHead+'<Relationships xmlns="'+pkg+'">'+sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+relns+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'</Relationships>';
 return zip([['[Content_Types].xml',types],['_rels/.rels',root],['xl/workbook.xml',wb],['xl/_rels/workbook.xml.rels',rel],...sheets.map(([,rows],i)=>['xl/worksheets/sheet'+(i+1)+'.xml',sheet(rows)])]);
}
