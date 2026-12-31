// Share the same pattern between JS and PostgREST so historical search reports
// are excluded before pagination as well as before publication.
export const emptySearchHeadline =
  "^[ ]*((ยัง)?(ไม่พบ|ไม่มี)(ข่าว|ความเคลื่อนไหว|รายงาน).*(24[ ]*ชั่วโมง|ช่วงตรวจสอบ|แหล่ง(ข่าว)?ที่กำหนด)|no (verified|fresh|new|significant|confirmed|reliable|distinct) .*(developments?|updates?|news|reports?|stories).*(24[- ]hours?|latest scan|search window|approved sources))";

const searchReport = new RegExp(emptySearchHeadline, "i");
export const isSearchReport = (headline: string) => searchReport.test(headline);
