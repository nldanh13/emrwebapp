// @vitest-environment node
import { describe,it,expect } from 'vitest';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {combineEncounterSources,buildVerifiedStayIndex,canonicalizeRowToVerifiedStay,mergeSameStayRows}=require('./source_merge');
describe('khóa đợt và mâu thuẫn ngày ra',()=>{
 it('cùng giờ nhập viện qua nhiều khóa lịch sử, giữ một đợt và cờ mâu thuẫn ngày ra',()=>{
  const base={'Mã BN':'FAKE01','Ngày vào viện':'08:00 01/05/2026'};
  const a={...base,'Research key':'fake_a','Ngày ra viện':'12:00 05/05/2026'};
  const b={...base,'Research key':'fake_b','Ngày ra viện':'12:00 07/05/2026'};
  const initial={'Mã BN':'FAKE01','Research key':'fake_a','T/G vào':'10:00 02/05/2026'};
  const rows=combineEncounterSources({initialRows:[initial],hchanhProfileRows:[a,b],hchanhDischargeRows:[a,b]});
  expect(rows).toHaveLength(1);
  expect(rows[0].__needs_manual_review).toContain('encounter_discharge_conflict');
  expect(rows[0].__needs_manual_review).not.toContain('encounter_match_ambiguous');
  expect(initial['Ngày vào viện']).toBeUndefined();
 });
 it('hai nguồn cùng khóa nhưng ngày ra khác nhau vẫn đánh dấu; cùng ngày khác giờ không coi là khác ngày',()=>{
  const a={'Mã BN':'FAKE02','Research key':'rk','Ngày vào viện':'08:00 01/05/2026','Ngày ra viện':'12:00 05/05/2026'};
  const b={...a,'Ngày ra viện':'12:00 06/05/2026'};
  expect(canonicalizeRowToVerifiedStay(a,buildVerifiedStayIndex([a],[b])).__needs_manual_review).toContain('encounter_discharge_conflict');
  expect(canonicalizeRowToVerifiedStay(a,buildVerifiedStayIndex([a],[{...a,'Ngày ra viện':'15:00 05/05/2026'}])).__needs_manual_review).toBeUndefined();
 });
 it('hai lần nhập viện khác nhau không chồng thời gian vẫn tách; không làm mất cờ QA',()=>{
  const a={'Mã BN':'FAKE03','Research key':'a','Ngày vào viện':'08:00 01/05/2026','Ngày ra viện':'05/05/2026'};
  const b={...a,'Research key':'b','Ngày vào viện':'08:00 20/05/2026','Ngày ra viện':'25/05/2026'};
  expect(combineEncounterSources({initialRows:[a,b],hchanhProfileRows:[a,b],hchanhDischargeRows:[a,b]})).toHaveLength(2);
  expect(mergeSameStayRows({__needs_manual_review:'alpha'},{__needs_manual_review:'beta'}).__needs_manual_review).toBe('alpha; beta');
 });
});

it('ưu tiên giờ nhập viện thực trong hồ sơ, không coi ngày không giờ là timestamp chính xác',()=>{
 const row={'Mã BN':'FAKE04','Research key':'fake','T/G vào':'10:00 03/05/2026','Ngày vào viện':'08:00 01/05/2026','Ngày ra viện':'07/05/2026'};
 const idx=buildVerifiedStayIndex([row],[row]);
 const out=canonicalizeRowToVerifiedStay(row,idx);
 expect(out['Ngày vào viện']).toBe('2026-05-01 08:00');
 expect(out.__verified_admission_precise).toBe('1');
 const dateOnly={...row,'Ngày vào viện':'01/05/2026'};
 expect(canonicalizeRowToVerifiedStay(dateOnly,buildVerifiedStayIndex([dateOnly],[dateOnly])).__verified_admission_precise).toBe('');
});
