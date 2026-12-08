import { useEffect,useMemo,useRef,useState } from 'react';
import * as api from '../../api.js';
import { C, FS } from '../../tokens.js';
import { Btn, Spinner } from '../shared.jsx';
import { inp } from './researchUi.jsx';
import { saveBlob } from './researchFormat.js';
import { useUnsavedChangesGuard } from '../../hooks/useTabActivity.js';
import { researchInput, compareAdmin, reportCsv, unsupported, isoDay, decisionKey, canApplyAdmin, planAdminMissing, isCompletedAdminSurgery } from './adminReconciliation.js';
import { reviewedWorkbook } from './adminReconciliationWorkbook.js';

const MAX_FETCH=10;
const PARTS=[['profile','Hồ sơ nền'],['discharge','Ra viện'],['surgery','Phẫu thuật']];
const str=v=>String(v??'').trim();
const day=v=>{const d=isoDay(v);return d?d.split('-').reverse().join('/'):str(v);};
const validEncounter=e=>e?.encounter_id&&!e.encounter_id.startsWith('enc_unresolved_');
const eligibleSurgery=s=>Boolean(s?.surgery_id&&isCompletedAdminSurgery(s));
function defaultEncounter(row,encounters){
 const list=encounters.filter(e=>e.patient_code===str(row.patient_code)&&isoDay(row.ngay_nhap_vien)&&isoDay(e.admission_date)===isoDay(row.ngay_nhap_vien));
 return list.length===1?list[0]:null;
}
export function AdminReconciliationView({ runId, visible, running=false }) {
 const [raw,setRaw]=useState('');
 const [report,setReport]=useState(null);
 const [choices,setChoices]=useState({});
 const [decisions,setDecisions]=useState({});
 const [queued,setQueued]=useState([]);
 const [rejected,setRejected]=useState([]);
 const [parts,setParts]=useState(PARTS.map(p=>p[0]));
 const [caseRow,setCaseRow]=useState(2);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 const [needsRefresh,setNeedsRefresh]=useState(false);
 const [onlyIssues,setOnlyIssues]=useState(true);
 const [caseOnly,setCaseOnly]=useState(false);
 const [page,setPage]=useState(0);
 const guard=useRef(false);
 useUnsavedChangesGuard(Boolean(raw || report));
 const rows=useMemo(()=>report?compareAdmin(report.input,report.data.patients,report.data.encounters,report.data.surgeries,choices):[],[report,choices]);
 const allPlan=useMemo(()=>report?planAdminMissing(report.input,rows,report.data.encounters,choices,report.data.surgeries,parts):{targets:[],blocked:[],manual:[],local:[]},[report,rows,choices,parts]);
 const sourceStale=Boolean(report&&(needsRefresh||report.runId!==runId||running));
 const disabled=busy||sourceStale;
 useEffect(()=>{if(running&&report)setNeedsRefresh(true);},[running,report]);
 const resetReview=()=>{setChoices({});setDecisions({});setQueued([]);setRejected([]);setPage(0);setCaseRow(2);};
 const compare=async()=>{
   if(guard.current||running)return;
   if(report&&Object.keys(decisions).length&&!window.confirm('Đối chiếu lại sẽ bỏ các quyết định duyệt trước. Tiếp tục?'))return;
   guard.current=true;setBusy(true);setError('');setNotice('');
   try {
     if (!runId) throw new Error('Kho chưa có đợt dữ liệu. Hãy quét và chuẩn hóa trước.');
     const input=researchInput(raw);
     const access=await api.getResearchIdentifiedAccess();
     if (!access?.allowed) throw new Error('Cần quyền supervisor/admin và quyền xuất có định danh đã được bệnh viện phê duyệt.');
     const codes=[...new Set(input.rows.map(r=>str(r.patient_code)).filter(c=>/^[A-Za-z0-9._-]{1,64}$/.test(c)))];
     if (!codes.length) throw new Error('Không có Mã BN hợp lệ.');
     const data=await api.getResearchAdminReconciliation({runId,patientCodes:codes});
     if (data?.run_id!==runId||!data.source_version||!Array.isArray(data.patients)||!Array.isArray(data.encounters)||!Array.isArray(data.surgeries))throw new Error('Kho trả về nguồn không hợp lệ.');
     setReport({input,data,runId,at:new Date().toISOString()});resetReview();setNeedsRefresh(false);
   }catch(e){setError(String(e?.message||'Không đối chiếu được.'));if(report)setNeedsRefresh(true);}
   finally{guard.current=false;setBusy(false);}
 };
 const clear=()=>{if(report&&Object.keys(decisions).length&&!window.confirm('Xóa dữ liệu tạm và các quyết định duyệt?'))return;setRaw('');setReport(null);resetReview();setError('');setNotice('');setNeedsRefresh(false);};
 const inputRow=report?.input.rows[caseRow-2];
 const samePatient=inputRow?(report?.data.encounters||[]).filter(e=>e.patient_code===str(inputRow.patient_code)):[];
 const getEncounter=(n)=>{
   const r=report?.input.rows[n-2];if(!r)return null;
   const choicesForCode=report.data.encounters.filter(e=>e.patient_code===str(r.patient_code));
   const id=choices[n]?.encounter_id;
   if(id){const found=choicesForCode.filter(e=>e.encounter_id===id);return found.length===1?found[0]:null;}
   return defaultEncounter(r,choicesForCode);
 };
 const selectedEncounter=getEncounter(caseRow);
 const surgeryList=(report?.data.surgeries||[]).filter(s=>selectedEncounter&&s.encounter_id===selectedEncounter.encounter_id&&s.patient_code===str(inputRow?.patient_code)&&eligibleSurgery(s));
 const changeChoice=(patch)=>{
   setChoices(prev=>({...prev,[caseRow]:{...prev[caseRow],...patch}}));
   setDecisions(prev=>Object.fromEntries(Object.entries(prev).filter(([k])=>!k.startsWith(caseRow+'|'))));
   setQueued(prev=>prev.filter(n=>n!==caseRow));setPage(0);
 };
 const addBatch=()=>{
   const seen=new Set(),next=[];
   for(const n of [...queued,...allPlan.targets.map(t=>t.row)]){
     const e=getEncounter(n);if(!validEncounter(e)||seen.has(e.patient_code))continue;
     seen.add(e.patient_code);next.push(n);if(next.length===MAX_FETCH)break;
   }
   setQueued(next);
   if(!next.length)setNotice('Không có đợt đủ khóa để lấy bổ sung. Chọn đợt hoặc quét lại danh sách bằng chức năng Thu thập dữ liệu.');
 };
 const toggleBatch=()=>{
   if(queued.includes(caseRow)){setQueued(prev=>prev.filter(n=>n!==caseRow));return;}
   if(!validEncounter(selectedEncounter)||queued.length>=MAX_FETCH||queued.some(n=>getEncounter(n)?.patient_code===selectedEncounter.patient_code))return;
   setQueued(prev=>[...prev,caseRow]);
 };
 const fetchBatch=async(allMissing=false)=>{
   const requestedParts=parts;
   if(guard.current||disabled||!(allMissing?allPlan.targets.length:queued.length)||!requestedParts.length)return;
   const targets=allMissing?allPlan.targets.map(({patient_code,encounter_id})=>({patient_code,encounter_id})):queued.map(n=>({patient_code:str(report.input.rows[n-2].patient_code),encounter_id:getEncounter(n)?.encounter_id||''}));
   const excluded=allMissing?' '+allPlan.blocked.length+' dòng thiếu khóa và '+allPlan.manual.length+' dòng cần chọn ca, '+allPlan.local.length+' dòng cần xử lý nguồn/nhóm sẽ không tự lấy.':'';
   if(!window.confirm('Lấy lại '+targets.length+' đợt từ EMR ('+PARTS.filter(p=>requestedParts.includes(p[0])).map(p=>p[1]).join(', ')+')?'+excluded+' Máy chủ chạy tuần tự theo cơ chế hiện có; không sửa EMR.'))return;
   guard.current=true;setBusy(true);setError('');setNotice('');setRejected([]);setNeedsRefresh(true);
   try{
     const access=await api.getResearchIdentifiedAccess();
     if(!access?.allowed)throw new Error('Không còn quyền truy cập định danh.');
     const r=await api.collectResearchAdminReconciliation({runId,adminTargets:targets,parts:requestedParts,sourceVersion:report.data.source_version,allMissing});
     if(r?.status!=='accepted'||r.run_id!==runId)throw new Error('Chưa xác nhận máy chủ nhận lô. Kiểm tra trạng thái tác vụ trước khi gửi lại.');
     setRejected((r.rejected||[]).map(x=>({row:allPlan.targets.find(t=>t.encounter_id===x.encounter_id)?.row,reason:x.reason})));
     setNotice(r.message+(r.missing_count?' Có '+r.missing_count+' đợt bị loại trước khi gọi EMR.':'')+' Chờ Thu thập và Chuẩn hóa kết thúc, rồi bấm Đối chiếu lại. Không tự gửi lại.');
     setQueued([]);
   }catch(e){setError(String(e?.message||'Không rõ kết quả nhận lô. Kiểm tra tác vụ trên máy chủ trước khi thử lại.'));}
   finally{guard.current=false;setBusy(false);}
 };
 const exportXlsx=async()=>{
   if(disabled||!report||guard.current)return;
   guard.current=true;setBusy(true);setError('');
   try{
     const access=await api.getResearchIdentifiedAccess();
     if(!access?.allowed)throw new Error('Không còn quyền xuất dữ liệu có định danh.');
     const current=await api.getResearchAdminReconciliation({runId,patientCodes:[...new Set(report.input.rows.map(r=>str(r.patient_code)).filter(c=>/^[A-Za-z0-9._-]{1,64}$/.test(c)))]});
     if(current?.source_version!==report.data.source_version){setNeedsRefresh(true);throw new Error('Kho đã thay đổi từ lúc đối chiếu. Hãy đối chiếu lại trước khi xuất.');}
     saveBlob('du_lieu_da_ra_soat.xlsx',new Blob([reviewedWorkbook(report.input,rows,decisions,{runId:report.runId,at:report.at})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
   }catch(e){setError(String(e?.message||'Không xuất được Excel.'));}
   finally{guard.current=false;setBusy(false);}
 };
 const shown=rows.filter(r=>(!onlyIssues||r.status!=='Khớp với kho')&&(!caseOnly||r.row===caseRow));
 const count=rows.filter(r=>r.status==='Khớp với kho').length;
 const applied=rows.filter(r=>canApplyAdmin(r)&&decisions[decisionKey(r)]==='apply').length;
 const reviewed=rows.filter(r=>Boolean(decisions[decisionKey(r)])).length;
 const unsupportedCols=report?unsupported.filter(k=>report.input.columns.includes(k)):[];
 return <div hidden={!visible} style={{padding:12,color:C.text}}>
   <h2 style={{fontSize:FS.lg,margin:'0 0 8px'}}>Đối chiếu dữ liệu hành chánh</h2>
   <p>So với bản dữ liệu đã chuẩn hóa trong kho. Lấy bổ sung theo đợt được chọn, không sửa EMR hoặc Excel gốc. Tối đa 200 dòng.</p>
   <label style={{display:'block',fontWeight:600}}>Dán bảng Excel (gồm tiêu đề patient_code, ngay_nhap_vien)
     <textarea aria-label="Dữ liệu Excel cần đối chiếu" value={raw} disabled={busy||Boolean(report)} onChange={e=>{setRaw(e.target.value);setError('');}} rows={5} style={{...inp,display:'block',width:'100%',boxSizing:'border-box',minHeight:100,resize:'vertical',marginTop:6}}/>
   </label>
   <p style={{fontSize:FS.xs,color:C.text2}}>Chỉ gửi Mã BN và khóa đợt khi cần đọc dữ liệu. Bảng nghiên cứu và quyết định duyệt nằm trong RAM; không tải lên server hoặc lưu localStorage. Để thay bảng, xóa dữ liệu tạm trước.</p>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
     <Btn variant="primary" disabled={busy||running||!raw.trim()||!runId} onClick={compare} style={{minHeight:40}}>{busy?<><Spinner size={12}/> Đang xử lý</>:report?'Đối chiếu lại':'Đối chiếu với kho'}</Btn>
     <Btn disabled={busy} onClick={clear} style={{minHeight:40}}>Xóa dữ liệu tạm</Btn>
     {report&&<Btn disabled={disabled} onClick={()=>saveBlob('doi_chieu_hanh_chanh.csv',new Blob([reportCsv(rows,report.runId)],{type:'text/csv;charset=utf-8'}))}>Xuất báo cáo CSV</Btn>}
     {report&&<Btn variant="primary" disabled={disabled} onClick={exportXlsx} style={{minHeight:40}}>Xuất Excel bản rà soát</Btn>}
   </div>
   {error&&<p role="alert" style={{color:C.red}}>{error}</p>}
   {notice&&<p role="status">{notice}</p>}
   {running&&<p role="status">Kho đang thu thập hoặc chuẩn hóa. Theo dõi tác vụ ở thanh trạng thái; không gửi lô mới.</p>}
   {report&&<>
     <p role="status"><b>{report.input.rows.length} dòng · {count}/{rows.length} ô khớp · {reviewed} ô đã duyệt · {applied} ô sẽ thay giá trị</b> · Run {report.runId}</p>
     {sourceStale&&<p role="alert" style={{color:C.amber}}>Nguồn có thể đã thay đổi. Sau khi tác vụ kết thúc, đối chiếu lại trước khi duyệt hoặc xuất.</p>}
     <section style={{background:C.surface,border:'1px solid '+C.border2,borderRadius:8,padding:12,marginBottom:12}}>
       <h3 style={{fontSize:FS.md,margin:'0 0 8px'}}>1. Chọn đợt và ca phẫu thuật</h3>
       <label style={{display:'block'}}>Dòng Excel <select aria-label="Chọn dòng Excel" style={{...inp,maxWidth:'100%'}} value={caseRow} disabled={busy} onChange={ev=>{setCaseRow(Number(ev.target.value));setPage(0);}}>
         {report.input.rows.map((r,i)=><option key={i} value={i+2}>Dòng {i+2} · {str(r.patient_code)} · {day(r.ngay_nhap_vien)}</option>)}
       </select></label>
       <label style={{display:'block',marginTop:8}}>Đợt điều trị cùng Mã BN <select aria-label="Chọn đợt điều trị" value={choices[caseRow]?.encounter_id||''} disabled={disabled} onChange={ev=>changeChoice({encounter_id:ev.target.value,surgery_id:''})} style={{...inp,maxWidth:'100%'}}>
         <option value="">Tự ghép nếu duy nhất đúng ngày vào Excel</option>
         {samePatient.filter(validEncounter).map((e,i)=><option key={e.encounter_id+'|'+i} value={e.encounter_id}>{day(e.admission_date)} → {day(e.discharge_date)||'chưa có ngày ra'} · {e.research_code||'chưa có Mã NC'} {e.needs_manual_review?'· cần kiểm tra':''}</option>)}
       </select></label>
       <p style={{fontSize:FS.xs,margin:'6px 0'}}> {selectedEncounter?'Đợt đang chọn: '+day(selectedEncounter.admission_date)+' → '+(day(selectedEncounter.discharge_date)||'chưa có ngày ra')+(selectedEncounter.needs_manual_review?' · Kho còn cờ cần kiểm tra; chỉ có thể lấy bổ sung, chưa duyệt giá trị.':''):'Không xác định được đợt. Nếu không có ứng viên, cần quét danh sách trước.'}</p>
       <label style={{display:'block'}}>Ca PT/TT trong đợt <select aria-label="Chọn ca phẫu thuật" value={choices[caseRow]?.surgery_id||''} disabled={disabled} onChange={ev=>changeChoice({surgery_id:ev.target.value})} style={{...inp,maxWidth:'100%'}}>
         <option value="">Chỉ tự ghép nếu có đúng một ca hợp lệ</option>
         {surgeryList.map((s,i)=><option key={s.surgery_id+'|'+i} value={s.surgery_id}>{day(s.surgery_datetime||s.surgery_date)} · {s.surgery_name||s.surgery_method||'PT/TT'} · {s.anesthesia_method||'chưa có vô cảm'}</option>)}
       </select></label>
       <p style={{fontSize:FS.xs}}>Chọn bằng chứng từ đợt/ca đúng, không chọn theo tên người bệnh hoặc đoán từ ngày mổ Excel. Chỉ chọn ca Hoàn tất đã ghép chắc chắn; loại bản ghi Không mổ, không tự chọn trạng thái chưa rõ.</p>
       <h3 style={{fontSize:FS.md,margin:'12px 0 8px'}}>2. Lấy bổ sung từ EMR</h3>
       <div style={{padding:10,border:'1px solid '+C.border2,borderRadius:6,marginBottom:10}}>
         <b>{allPlan.targets.length} đợt chưa có nguồn nhóm đã chọn · {allPlan.blocked.length} dòng cần xác minh đợt · {allPlan.local.length} dòng cần xử lý nguồn/nhóm · {allPlan.manual.length} dòng cần chọn ca</b>
         <p style={{fontSize:FS.xs}}>Lấy các đợt chưa có nguồn của nhóm được tích bên dưới, tối đa 200. Nếu đã có một nhóm trong kho, hãy bỏ tích nhóm đó để lấy riêng nhóm thiếu. Ca đã lấy, còn cờ QA hoặc thiếu sinh hiệu trong hồ sơ nền cần xử lý nguồn tại kho, không tự đọc lại. Lô tay dùng khi cần xác minh lại có chủ đích.</p>
         <Btn variant="primary" disabled={disabled||!allPlan.targets.length} onClick={()=>fetchBatch(true)} style={{minHeight:40}}>Lấy toàn bộ {allPlan.targets.length} đợt còn thiếu</Btn>
         {!!allPlan.blocked.length&&<details><summary>Dòng chưa đủ căn cứ lấy bổ sung ({allPlan.blocked.length})</summary><p>{allPlan.blocked.join(', ')}</p></details>}
         {!!allPlan.local.length&&<details><summary>Dòng cần xử lý nguồn tại kho hoặc chọn lại nhóm ({allPlan.local.length})</summary><p>{allPlan.local.join(', ')}</p></details>}
         {!!allPlan.manual.length&&<details><summary>Dòng cần chọn nguồn hoặc ca mổ ({allPlan.manual.length})</summary><p>{allPlan.manual.join(', ')}</p></details>}
         {!!rejected.length&&<details open><summary>Máy chủ loại {rejected.length} đợt vì nguồn chưa chắc chắn</summary>{rejected.map((r,i)=><p key={i}>Dòng {r.row??'—'}: {r.reason}</p>)}</details>}
       </div>
       <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
         <Btn disabled={disabled||!validEncounter(selectedEncounter)||(!queued.includes(caseRow)&&queued.length>=MAX_FETCH)} onClick={toggleBatch}>{queued.includes(caseRow)?'Bỏ đợt khỏi lô':'Thêm đợt đang chọn'}</Btn>
         <Btn disabled={disabled} onClick={addBatch}>Chuẩn bị tối đa 10 đợt còn thiếu</Btn>
         <Btn disabled={disabled||!queued.length} onClick={()=>setQueued([])}>Xóa lô</Btn>
       </div>
       <p><b>Lô đã chọn: {queued.length}/{MAX_FETCH} đợt</b></p>
       {queued.length>0&&<ul style={{margin:'4px 0',paddingLeft:22}}>{queued.map(n=><li key={n}>Dòng {n} · {str(report.input.rows[n-2].patient_code)} · {day(getEncounter(n)?.admission_date)} <button type="button" aria-label={'Bỏ dòng '+n+' khỏi lô'} disabled={disabled} onClick={()=>setQueued(old=>old.filter(x=>x!==n))}>Bỏ</button></li>)}</ul>}
       <div style={{display:'flex',gap:12,flexWrap:'wrap',margin:'8px 0'}}>{PARTS.map(([key,label])=><label key={key}><input type="checkbox" checked={parts.includes(key)} disabled={disabled} onChange={ev=>setParts(old=>ev.target.checked?[...old,key]:old.filter(p=>p!==key))}/> {label}</label>)}</div>
       <Btn variant="primary" disabled={disabled||!queued.length||!parts.length} onClick={()=>fetchBatch(false)} style={{minHeight:40}}>Lấy bổ sung lô đã chọn</Btn>
       <p style={{fontSize:FS.xs,color:C.text2}}>Chỉ đọc ba nhóm đã chọn, qua hàng đợi chung. Lô chọn tay bị từ chối nếu có dòng nguồn mơ hồ; chế độ toàn bộ bỏ riêng đợt chưa đủ căn cứ và báo số lượng. Lô nhận thành công không có nghĩa tất cả dữ liệu đã được lấy. Đối chiếu lại sau khi chuẩn hóa kết thúc.</p>
     </section>
     <h3 style={{fontSize:FS.md}}>3. Duyệt từng ô và xuất Excel</h3>
     {!!unsupportedCols.length&&<p style={{fontSize:FS.xs}}>Chưa đối chiếu tự động: {unsupportedCols.join(', ')}. Các biến khảo sát giữ nguyên. Nếu thay giới tính chữ, cần kiểm tra lại mã giới tính; thời gian nằm viện phải thống nhất quy ước nghiên cứu.</p>}
     <label><input type="checkbox" checked={onlyIssues} onChange={ev=>{setOnlyIssues(ev.target.checked);setPage(0);}}/> Chỉ hiện ô cần kiểm tra</label>{' '}
     <label><input type="checkbox" checked={caseOnly} onChange={ev=>{setCaseOnly(ev.target.checked);setPage(0);}}/> Chỉ dòng đang chọn</label>
     <div style={{overflowX:'auto',marginTop:8}}>
       <table style={{borderCollapse:'collapse',width:'100%',fontSize:FS.sm}}>
         <thead><tr>{['Dòng','Mã BN','Biến','Excel','Kho','Kết quả / lý do','Duyệt'].map(h=><th key={h} style={{textAlign:'left',padding:8,borderBottom:'1px solid '+C.border2}}>{h}</th>)}</tr></thead>
         <tbody>{shown.slice(page*50,page*50+50).map(r=><tr key={decisionKey(r)}>
           {[r.row,r.patient_code,r.label,r.old,r.next,r.status+(r.note?' — '+r.note:'')].map((v,i)=><td key={i} style={{padding:8,verticalAlign:'top',borderBottom:'1px solid '+C.border2,overflowWrap:'anywhere',minWidth:i===3||i===4?100:undefined}}>{v||'—'}</td>)}
           <td style={{padding:8,borderBottom:'1px solid '+C.border2}}><select aria-label={'Duyệt dòng '+r.row+' '+r.column} disabled={disabled} value={decisions[decisionKey(r)]||''} onChange={ev=>{const v=ev.target.value;setDecisions(old=>{const n={...old};if(v)n[decisionKey(r)]=v;else delete n[decisionKey(r)];return n;});}}>
             <option value="">Chưa duyệt</option><option value="keep">Giữ Excel</option>{canApplyAdmin(r)&&<option value="apply">Dùng giá trị kho</option>}
           </select></td>
         </tr>)}</tbody>
       </table>
     </div>
     <div style={{display:'flex',gap:8,alignItems:'center',marginTop:8}}>
       <Btn disabled={page===0} onClick={()=>setPage(p=>p-1)}>Trước</Btn><span>{shown.length?page*50+1:0}–{Math.min((page+1)*50,shown.length)} / {shown.length}</span><Btn disabled={(page+1)*50>=shown.length} onClick={()=>setPage(p=>p+1)}>Sau</Btn>
     </div>
     <p style={{fontSize:FS.xs,color:C.text2}}>Excel mới chứa toàn bộ cột và giá trị đã dán, dữ liệu gốc, bản rà soát, nhật ký. Ô chưa duyệt giữ nguyên và ghi trạng thái; không phải toàn bộ đã xác nhận. Không sao chép công thức, kiểu ô hay các sheet khác của file gốc. Chỉ lưu ở nơi được phép.</p>
   </>}
 </div>;
}
