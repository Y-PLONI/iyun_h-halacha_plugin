// שליחת מייל דרך ה-host (feedback.sendEmail) עם fallback ל-mailto.

import { callOtzaria, hasOtzaria } from './sdk';

export interface MailInput {
  to: string;
  subject: string;
  body: string;
}

/**
 * שולח דרך ה-host של אוצריא. בתוך WebView לא נופלים ל-mailto במקרה כשל:
 * הוא עלול רק להעביר את הדפדפן למיקוד בלי לפתוח הודעה, והשגיאה תוצג למשתמש.
 * מחוץ לאוצריא משתמשים ב-mailto (ללא צירוף קבצים אוטומטי).
 */
export async function sendMail(input: MailInput): Promise<boolean> {
  if (hasOtzaria()) {
    const ok = await callOtzaria<boolean>('feedback.sendEmail', {
      to: input.to,
      subject: input.subject,
      body: input.body,
      includeSystemInfo: false,
    });
    if (!ok) throw new Error('אוצריא לא אישרה את שליחת המייל. בדוק את הרשאת שליחת המייל של התוסף.');
    return true;
  }
  const href = `mailto:${encodeURIComponent(input.to)}?subject=${encodeURIComponent(
    input.subject,
  )}&body=${encodeURIComponent(input.body)}`;
  window.location.href = href;
  return true;
}
