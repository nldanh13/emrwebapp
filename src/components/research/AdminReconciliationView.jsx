import { useState } from 'react';
import * as api from '../../api.js';
import { C, FS } from '../../tokens.js';
import { Btn, Spinner } from '../shared.jsx';
import { inp } from './researchUi.jsx';
import { saveBlob } from './researchFormat.js';
import { useUnsavedChangesGuard } from '../../hooks/useTabActivity.js';
import { readGrid, researchInput, compareAdmin, reportCsv, unsupported } from './adminReconciliation.js';

export function AdminReconciliationView({ runId, visible }) {
  const [raw,setRaw]=useState('');
  const [report,setReport]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [onlyIssues,setOnlyIssues]=useState(true);
  const [page,setPage]=useState(0);
  useUnsavedChangesGuard(Boolean(raw || report));
  const compare=async()=>{
    setError('');setReport(null);setBusy(true);setPage(0);
    try {
      if (!runId) throw new Error('Kho chưa có đợt dữ liệu. Hãy quét và chuẩn hóa trước.');
      const input=researchInput(raw);
      const access=await api.getResearchIdentifiedAccess();
      if (!access?.allowed) throw new Error('Cần quyền supervisor/admin và bật quyền xuất có định danh đã được bệnh viện phê duyệt.');
      // Dùng API xuất có sẵn, quyền + audit server giữ nguyên. Cố định cùng run, không mở EMR.
      const tables=[];
      const required=[['patient_master','patient_code','birth_date'],['encounters','patient_code','encounter_id','admission_date','needs_manual_review'],['surgery_results','patient_code','encounter_id','encounter_match_status','is_within_encounter']];
      for (const [table,...cols] of required) {
        const {blob}=await api.downloadResearchArchiveCsv({table,runId,redact:false});
        if (blob.size>32*1024*1024) throw new Error('Bảng kho quá lớn để đối chiếu trên trình duyệt. Không tạo kết quả.');
        const parsed=readGrid(await blob.text(),',');
        if (cols.some(c=>!parsed.columns.includes(c))) throw new Error('Bảng nguồn thiếu khóa/cột bắt buộc; hãy chuẩn hóa lại hoặc kiểm tra quyền xuất.');
        tables.push(parsed.rows);
      }
      const rows=compareAdmin(input,...tables);
      setReport({rows,runId,caseCount:input.rows.length,unsupported:unsupported.filter(k=>input.columns.includes(k))});
    } catch(e) { setError(String(e?.message||'Không đối chiếu được.')); }
    finally {setBusy(false);}
  };
  const clear=()=>{setRaw('');setReport(null);setError('');setPage(0);};
  const rows=report?.rows||[];
  const shown=onlyIssues?rows.filter(r=>r.status!=='Khớp với kho'):rows;
  const count=rows.filter(r=>r.status==='Khớp với kho').length;
  return <div hidden={!visible} style={{padding:12,color:C.text}}>
    <h2 style={{fontSize:FS.lg,margin:'0 0 8px'}}>Đối chiếu dữ liệu hành chánh</h2>
    <p style={{color:C.text2}}>Chỉ so với bản dữ liệu đã chuẩn hóa trong kho, không xác nhận EMR trực tiếp. Không thay đổi bệnh án hay Excel gốc. Tối đa 200 dòng, ghép theo Mã BN và ngày vào viện.</p>
    <label style={{display:'block',fontWeight:600}}>Sao chép bảng từ Excel (gồm tiêu đề patient_code, ngay_nhap_vien)
      <textarea aria-label="Dữ liệu Excel cần đối chiếu" value={raw} disabled={busy} onChange={e=>{setRaw(e.target.value);setReport(null);setError('');setPage(0);}}
        rows={5} style={{...inp,display:'block',width:'100%',boxSizing:'border-box',resize:'vertical',marginTop:6}} />
    </label>
    <p style={{fontSize:FS.xs,color:C.text2}}>Chỉ thực hiện trên máy được phép xử lý bệnh án. Khi bấm đối chiếu, trình duyệt đọc ba bảng có định danh của run hiện tại theo quyền xuất hiện có; không gửi bảng Excel lên máy chủ. Dữ liệu tạm ở RAM, không lưu localStorage.</p>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
      <Btn variant="solidPrimary" disabled={busy||!raw.trim()||!runId} onClick={compare} style={{minHeight:40}}>{busy?<><Spinner size={12}/> Đang đọc kho</>:'Đối chiếu với kho'}</Btn>
      <Btn disabled={busy} onClick={clear} style={{minHeight:40}}>Xóa dữ liệu tạm</Btn>
      {report&&<Btn disabled={busy} style={{minHeight:40}} onClick={()=>saveBlob('doi_chieu_hanh_chanh.csv',new Blob([reportCsv(rows,report.runId)],{type:'text/csv;charset=utf-8'}))}>Xuất báo cáo CSV</Btn>}
    </div>
    {error&&<p role="alert" style={{color:C.red}}>{error}</p>}
    {report&&<>
      <p role="status"><b>{report.caseCount} dòng · {count}/{rows.length} ô khớp với kho · {rows.length-count} ô cần xem</b> · Run {report.runId}</p>
      {report.runId!==runId&&<p role="alert" style={{color:C.amber}}>Run hiện tại đã đổi; kết quả này thuộc run cũ. Đối chiếu lại nếu cần.</p>}
      {!!report.unsupported.length&&<p style={{color:C.text2}}>Chưa đối chiếu tự động: {report.unsupported.join(', ')}. Các biến khảo sát cũng giữ nguyên.</p>}
      <label><input type="checkbox" checked={onlyIssues} onChange={e=>{setOnlyIssues(e.target.checked);setPage(0);}}/> Chỉ hiện ô cần kiểm tra</label>
      <div style={{overflowX:'auto',marginTop:8}}>
        <table style={{borderCollapse:'collapse',width:'100%',fontSize:FS.sm}}>
          <thead><tr>{['Dòng','Mã BN','Biến','Excel','Kho','Kết quả / lý do'].map(h=><th key={h} style={{textAlign:'left',padding:8,borderBottom:'1px solid '+C.border2}}>{h}</th>)}</tr></thead>
          <tbody>{shown.slice(page*50,page*50+50).map(r=><tr key={r.row+'|'+r.column}>{[r.row,r.patient_code,r.label,r.old,r.next,r.status+(r.note?' — '+r.note:'')].map((v,i)=><td key={i} style={{padding:8,verticalAlign:'top',borderBottom:'1px solid '+C.border2,overflowWrap:'anywhere',minWidth:i===3||i===4?100:undefined}}>{v||'—'}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <div style={{display:'flex',gap:8,alignItems:'center',marginTop:8}}>
        <Btn disabled={page===0} onClick={()=>setPage(p=>p-1)}>Trước</Btn>
        <span>{shown.length? page*50+1:0}–{Math.min((page+1)*50,shown.length)} / {shown.length}</span>
        <Btn disabled={(page+1)*50>=shown.length} onClick={()=>setPage(p=>p+1)}>Sau</Btn>
      </div>
      <p style={{fontSize:FS.xs,color:C.text2}}>Báo cáo CSV chứa Mã BN; chỉ lưu trong phạm vi được phép. Sai khác là đề nghị rà soát, không tự sửa hay coi là lỗi bệnh án. Nếu thiếu nguồn, kiểm tra lại đợt, dùng Tra cứu người bệnh để lấy bổ sung rồi chuẩn hóa và đối chiếu lại.</p>
    </>}
  </div>;
}
