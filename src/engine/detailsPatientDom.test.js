// @vitest-environment node
import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const source=readFileSync(new URL('../../worker/main_worker.py',import.meta.url),'utf8');
const body=source.match(/_DETAILS_STATE_JS = r"""([\s\S]*?)"""/)?.[1];
function snapshot(html,ajax=0,url='https://example.invalid/record'){
 const dom=new JSDOM(html,{url});
 try{
   const {window}=dom;
   Object.defineProperty(window.document,'readyState',{value:'complete'});
   Object.defineProperty(window.HTMLElement.prototype,'innerText',{configurable:true,get(){return this.textContent}});
   window.HTMLElement.prototype.getClientRects=function(){return this.closest('[hidden],[style="display:none"]')?[]:[{}]};
   window.jQuery={active:ajax};
   return new Function('document','window','location','getComputedStyle',body)(window.document,window,window.location,window.getComputedStyle.bind(window));
 }finally{dom.window.close();}
}
describe('DOM mở hồ sơ giả lập',()=>{
 it('nhận đúng mã được hiển thị và menu, không lấy mã từ danh sách',()=>{
   const a=snapshot('<span id="lblMaBN">TEST001</span><div id="divMenuContent" hidden></div><a id="showDsYLenh">Y lệnh</a>');
   expect(a.ids).toEqual(['TEST001']);expect(a.menu).toBe(true);expect(a.list).toBe(false);
   const b=snapshot('<table id="tblNoiTru"><tr><td>Mã BN: TEST001</td></tr></table><div id="divMenuContent"></div>');
   expect(b.ids).toEqual([]);expect(b.list).toBe(true);
 });
 it('phân biệt mã khác, nhãn và dữ liệu chưa tải',()=>{
   const a=snapshot('<label>Mã BN:</label><span>TEST002</span><div id="divMenuContent"></div>',1);
   expect(a.ids).toEqual(['TEST002']);expect(a.busy).toBe(true);
   const b=snapshot('<span id="lblMaBN" hidden>TEST001</span><span>Mã BN: TEST002</span><div aria-busy="true"></div>');
   expect(b.ids).toEqual(['TEST002']);expect(b.busy).toBe(true);
 });
 it('bảng y lệnh chỉ nhận dòng thật hoặc thông báo rỗng rõ ràng',()=>{
   const a=snapshot('<table id="tblYLenh"><tbody id="tbodyylenh"><tr id="tr1"><td>Phiếu giả</td></tr></tbody></table>');
   expect(a.rows).toBe(1);expect(a.empty).toBe(false);
   const b=snapshot('<table id="tblYLenh"><tbody id="tbodyylenh"><tr><td>Không có dữ liệu</td></tr></tbody></table>');
   expect(b.rows).toBe(0);expect(b.empty).toBe(true);
   const c=snapshot('<table id="tblYLenh"><tbody id="tbodyylenh"><tr><td>Đang tải</td></tr></tbody></table>');
   expect(c.busy).toBe(true);expect(c.empty).toBe(false);
 });
});
