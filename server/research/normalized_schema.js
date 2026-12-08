'use strict';

const { TREATMENT_COST_COLUMNS } = require('./billing_summary');
const { CONSULT_COLUMNS } = require('./consult_summary');

// Phiên bản schema và danh sách cột của các bảng chuẩn hóa (khớp server/research/data_dictionary.js).

// v9: strict date parsing, typed numeric filters/custom fields 1/0, và bỏ
// patient-level surgery fallback khi chuẩn hóa medication_orders.
// v10: Mã NC duy nhất/ổn định, ghép theo Research key, qa_report.json +
// encounter_review.csv + normalize_state.json + normalize_history.jsonl.
// v11: gộp dòng chuyển khoa chung Mã nội trú lấy ngày vào sớm nhất.
// v12: bỏ dòng XN/CĐHA thô giống hệt nhau; QA báo kết quả mâu thuẫn.
// v13: ghép lượt theo Mã NC đã chuẩn hóa/ngày vào-ra duy nhất, không đoán ca mơ hồ.
// v14: bảng chuẩn hóa không còn dấu ' trước số âm/"+" (lỗi ghi CSV cũ); chuẩn hóa lại toàn bộ.
// v15: thêm patient_key (mã người bệnh giả danh, bảng liên kết patient_link.csv của kho);
//      dataset chọn biến/dataset cuối/bảng mã hóa không còn Mã BN và họ tên.
// v16: bổ sung parser cấu trúc cho y lệnh và diễn biến lâm sàng.
// v17: XN lossless — không tự xóa các lần xét nghiệm giống nhau; mỗi dòng có ID riêng.
// v18: provenance + chuẩn hóa đơn vị XN bảo thủ; parser thuốc đầy đủ.
// v19: giữ toàn bộ XN/CĐHA trong analysis_ready và CĐHA lossless.
// v20: lưu bằng chứng/lý do matching từng dòng; Mã NC không tham gia quyết định matching.
// v21: analysis_ready chỉ giữ biến/tóm tắt theo encounter; chi tiết XN/CĐHA ở bảng dài,
//      không nhét toàn bộ kết quả của một đợt vào các ô JSON/text cực lớn.
// v22: Mã BN là khóa nguồn duy nhất; bỏ các cột mã EMR không thu thập (emr_admission_id, emr_treatment_id, emr_noitru_id).
// v23: thêm sinh hiệu lúc vào viện từ Phiếu vào viện cho Kho nghiên cứu.
// v24: một đợt tính từ lúc nhận Cấp cứu (24 giờ trước giờ vào khoa khi chưa có giờ vào viện)
//      đến hết ngày ra viện (ngày ra chỉ có ngày không còn bị hiểu là 00:00).
// v25: các dòng khoa có khoảng vào–ra chồng nhau là một đợt; Mã NC cũ dùng chung cho nhiều Mã BN
//      trong file hành chánh bị bỏ; 24 giờ trước giờ vào áp cho mọi đợt.
// v26: đợt kéo dài theo khoảng vào–ra cả lần nằm viện ghi trên dòng y lệnh; ngày phẫu thuật ghi
//      kiểu tháng/ngày được đọc đúng.
// v27: kết quả trước nhập viện / sau ra viện (≤ 30 ngày) gắn kèm đợt gần nhất, đánh dấu
//      encounter_match_method = pre_admission / post_discharge, is_within_encounter = 0.
// v28: chỉ gắn kết quả trước nhập viện tối đa 3 ngày; sau ra viện không gắn vào đợt.
// v29: gộp đợt đọc mốc vào giống bước ghép ("Ngày vào viện" trước "T/G vào"); khoảng nằm viện trên
//      dòng y lệnh phủ các đợt liền nhau (cách ≤ 1 ngày) thì nối thành một lần nằm viện.
// v30: ngày cuối khoảng lấy dữ liệu không còn bị dùng làm ngày ra viện; đợt chưa có ngày ra dùng số
//      ngày điều trị của EMR làm mốc kết thúc khi ghép.
// v31: liều thuốc phối hợp "25/5 mg" và tên thuốc cắt đúng ở chữ có dấu; bỏ dòng phẫu thuật chỉ có ngày.
// v32: ngày ra viện trên trang ra viện EMR thắng ngày ra cũ chép trên dòng y lệnh; giờ mổ trống trên EMR
//      (hiện giờ lúc lấy dữ liệu) dùng ngày trên danh sách phẫu thuật (surgery_time_source).
// v33: giữ đầy đủ chi tiết form phẫu thuật: giờ kết thúc, ICD, ekip, mô tả/trình tự,
//      diễn biến, dặn dò và người hoàn tất; Select2 được đọc từ live DOM ở worker.
// v34: ngày mổ lấy từ danh sách phẫu thuật (EMR trống giờ) không còn mang giờ 00:00 bịa ra.
// v35: ngày mổ EMR chỉ ghi ngày (không giờ) cũng để trống giờ, không ghi 00:00.
// v36: parser y lệnh không tạo route giả khi nguồn không ghi đường dùng và không biến
//      chỉ định chăm sóc/xuất viện thành thuốc chỉ vì có từ "uống/tiêm".
// v37: đối chiếu ngày ra viện dùng chung bất thường với đúng hồ sơ theo Mã BN + Research key;
//      buộc các run đã chuẩn hóa bằng logic cũ chạy lại thay vì trả cache cũ.
// v38: lấy ngày ra từ profile làm fallback để hoàn chỉnh khoảng nằm viện khi discharge thiếu ngày;
//      ưu tiên ngày ra từ discharge nếu có.
// v39: ghép kết quả bằng khóa EMR treatment/admission/noitru khi khóa ánh xạ duy nhất tới encounter.
// v40: chuẩn hóa alias CBC; snapshot NEU/LYM/MONO chỉ lấy tỷ lệ %, số lượng tuyệt đối
//      luôn nằm riêng ở lab_results, không trộn vào các cột snapshot không có đơn vị.
// v41: analysis_ready thêm chi phí điều trị (cột cost_*): 16 ô Tổng hợp chi phí của EMR và tổng
//      tự cộng từ dòng bảng kê; nguồn hchanh_billing.csv (phần Chi phí, lấy mặc định).
// v42: medication_orders thêm thuốc từ bảng kê chi phí của đợt (order_action=billed, source=hchanh_billing,
//      tên + tổng số lượng cả đợt, không có ngày giờ): Lịch sử y lệnh thường chỉ ghi "Dự trù thuốc".
// v43: giờ ra một khoa (ra trước vào, hoặc còn y lệnh của chính lần nằm viện sau mốc đó) không còn được
// lấy làm giờ ra viện; dòng "Ngưng y lệnh thuốc tiêm truyền" không còn thành thuốc tên "tiêm".
// v44: analysis_ready thêm Sổ biên bản hội chẩn của đợt (cột consult_*): số lần, thời gian đầu/cuối và
//      các ô của SBBHC đã hoàn tất, nhiều phiếu nối " | "; nguồn hchanh_consult.csv (phần tùy chọn Hội chẩn).
// v45: phân biệt mâu thuẫn ngày ra với khóa nhập viện; giữ và khử lặp cờ QA.
const NORMALIZED_SCHEMA_VERSION = 45;

const NORMALIZED_COLUMNS = {
  patients: [
    'patient_code', 'patient_key', 'patient_name', 'sex', 'birth_date', 'age', 'birth_year',
    'address', 'phone_number', 'citizen_id', 'insurance_subject', 'insurance_card', 'insurance_type',
    'insurance_valid_from', 'insurance_valid_to', 'first_research_code', 'encounter_count',
    'source_input', 'source_run_id', 'row_hash',
  ],
  encounters: [
    'encounter_id', 'research_code', 'patient_code', 'patient_key', 'admission_date', 'discharge_date',
    'treatment_duration', 'department', 'room_bed',
    'admission_pulse', 'admission_temperature', 'admission_bp_systolic', 'admission_bp_diastolic',
    'admission_respiratory_rate', 'admission_weight_kg', 'admission_height_cm',
    'admission_diagnosis', 'discharge_diagnosis',
    'diagnosis_raw', 'comorbidity_text', 'complication_text', 'discharge_status',
    'surgery_date', 'needs_manual_review',
    'source_run_id', 'source_status', 'row_hash',
  ],
  diagnoses: [
    'diagnosis_id', 'research_code', 'patient_code', 'patient_key', 'encounter_id', 'diagnosis_date',
    'diagnosis_type', 'icd_code', 'diagnosis_text', 'source', 'source_run_id', 'row_hash',
  ],
  lab_results: [
    'lab_result_id', 'research_code', 'patient_code', 'patient_key', 'encounter_id', 'encounter_match_status', 'encounter_match_method', 'encounter_match_reason', 'lab_datetime', 'lab_date',
    'lab_group', 'lab_order_id', 'test_name_raw', 'test_name_norm', 'result_raw', 'result_operator', 'result_num', 'result_text',
    'unit', 'result_num_norm', 'unit_norm', 'unit_conversion_status', 'ref_range_raw', 'flag_raw', 'flag_norm',
    'days_from_admission', 'days_from_surgery', 'days_from_discharge', 'is_within_encounter',
    'source_type', 'source_quality', 'source_file', 'source_run_id', 'row_hash',
  ],
  imaging_results: [
    'imaging_id', 'research_code', 'patient_code', 'patient_key', 'encounter_id', 'encounter_match_status', 'encounter_match_method', 'encounter_match_reason', 'ordered_at', 'order_date',
    'service_name_raw', 'modality', 'body_region', 'result_text', 'conclusion_text',
    'status', 'days_from_admission', 'days_from_surgery', 'days_from_discharge', 'is_within_encounter',
    'source_type', 'source_quality', 'source_file', 'source_run_id', 'row_hash',
  ],
  surgery_results: [
    'surgery_id', 'research_code', 'patient_code', 'patient_key', 'encounter_id', 'encounter_match_status', 'encounter_match_method', 'encounter_match_reason', 'surgery_datetime', 'surgery_date', 'surgery_end_datetime',
    'surgery_name', 'service_object', 'surgery_method', 'anesthesia_method', 'surgery_class', 'status', 'icd9_code',
    'preop_diagnosis', 'preop_icd10', 'postop_diagnosis', 'postop_icd10',
    'procedure_description', 'surgery_sequence',
    'primary_surgeon', 'primary_anesthesiologist', 'assistant_surgeon_1', 'assistant_surgeon_2', 'scrub_nurse', 'anesthesia_technician',
    'disease_course', 'postop_instructions', 'postop_comorbidities', 'completed_by', 'operating_room',
    'days_from_admission', 'days_from_discharge', 'is_within_encounter', 'surgery_time_source',
    'source', 'source_type', 'source_quality', 'source_file', 'source_run_id', 'row_hash',
  ],
  medication_orders: [
    'med_order_id', 'research_code', 'patient_code', 'patient_key', 'encounter_id', 'encounter_match_status', 'encounter_match_method', 'encounter_match_reason', 'order_datetime', 'order_date',
    'drug_name_raw', 'drug_name_norm', 'drug_group_guess', 'active_ingredient', 'route_raw', 'route_norm',
    'dose_raw', 'times_per_day', 'schedule', 'order_action', 'parser_confidence', 'source_field', 'raw_line',
    'surgery_datetime_ref', 'surgery_date_ref', 'postop_day_index', 'postop_day_label', 'is_postop_day_1_3',
    'days_from_admission', 'days_from_discharge', 'is_within_encounter',
    'source', 'source_type', 'source_quality', 'source_file', 'source_run_id', 'row_hash',
  ],
  medication_day_summary: [
    'research_code', 'patient_code', 'patient_key', 'encounter_id', 'order_date', 'drug_count',
    'route_set', 'drugs_display', 'drugs_json', 'source_run_id', 'row_hash',
  ],
  clinical_notes: [
    'note_id', 'research_code', 'patient_code', 'patient_key', 'encounter_id', 'encounter_match_status', 'encounter_match_method', 'encounter_match_reason', 'note_datetime', 'note_date',
    'doctor_name', 'note_type', 'clinical_text', 'order_text', 'status',
    'days_from_admission', 'days_from_discharge', 'is_within_encounter',
    'source', 'source_type', 'source_quality', 'source_file', 'source_run_id', 'row_hash',
  ],
  clinical_events: [
    'clinical_event_id', 'research_code', 'patient_code', 'patient_key', 'encounter_id', 'encounter_match_status', 'encounter_match_method', 'encounter_match_reason',
    'event_datetime', 'event_date', 'doctor_name', 'event_type', 'event_subtype',
    'value_raw', 'value_norm', 'negated', 'certainty', 'source_text', 'parser_rule', 'confidence',
    'days_from_admission', 'days_from_discharge', 'is_within_encounter',
    'source', 'source_type', 'source_quality', 'source_file', 'source_run_id', 'row_hash',
  ],
  patient_day: [
    'research_code', 'patient_code', 'patient_key', 'encounter_id', 'date', 'hospital_day',
    'has_lab', 'lab_count', 'has_imaging', 'imaging_count', 'has_surgery', 'surgery_count', 'has_medication', 'medication_count',
    'hb', 'hct', 'neutrophil', 'lymphocyte', 'monocyte', 'rdw', 'plt',
    'creatinine', 'egfr', 'wbc', 'crp', 'source_run_id', 'row_hash',
  ],
  analysis_ready: [
    'research_code', 'encounter_id', 'patient_code', 'patient_key', 'patient_name', 'sex', 'birth_year', 'age',
    'admission_date', 'surgery_date', 'discharge_date', 'hospital_stay_days', 'time_to_surgery_hours',
    'diagnosis_raw',
    'admission_pulse', 'admission_temperature', 'admission_bp_systolic', 'admission_bp_diastolic',
    'admission_respiratory_rate', 'admission_weight_kg', 'admission_height_cm',
    // inference fields (injury_side_suggested, hip_fracture_suggested, v.v.) được sinh động theo analysis_config
    // và được gộp vào đây bởi writeCsvDynamic — không hardcode ở đây để tránh cột rỗng với NC khác chuyên khoa
    'surgery_name', 'surgery_method', 'anesthesia_method', 'comorbidity_text', 'complication_text',
    'hb', 'hct', 'neutrophil', 'lymphocyte', 'monocyte', 'rdw', 'plt',
    'lab_result_count', 'imaging_result_count',
    ...TREATMENT_COST_COLUMNS,
    ...CONSULT_COLUMNS,
    'needs_manual_review', 'source_run_id', 'row_hash',
  ],
  extract_status: [
    'research_code', 'encounter_id', 'patient_code', 'patient_key', 'patient_name', 'popup_status', 'xn_status', 'cdha_status',
    'profile_status', 'discharge_status', 'surgery_status', 'order_history_status',
    'overall_status', 'completion_level', 'ready_for_analysis', 'missing_required',
    'lab_count', 'imaging_count', 'surgery_count', 'medication_count',
    'last_error', 'source_run_id',
  ],
};

module.exports = {
  NORMALIZED_SCHEMA_VERSION,
  NORMALIZED_COLUMNS,
};
