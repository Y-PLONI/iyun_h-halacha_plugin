// פתיחת מייל לשליחה: ב-Gmail בדפדפן (app.openUrl), או בתוכנת המייל של המחשב
// (feedback.sendEmail, שפותח קישור mailto דרך מערכת ההפעלה).

import { callOtzaria, hasOtzaria } from './sdk';

export interface MailInput {
  to: string;
  subject: string;
  body: string;
}

/**
 * gmail — חלון כתיבה של Gmail בדפדפן ברירת המחדל.
 * system — תוכנת המייל שמוגדרת במחשב לקישורי mailto.
 */
export type MailClient = 'gmail' | 'system';

/** כתובת חלון כתיבת הודעה חדשה ב-Gmail, עם נמען, נושא וגוף ממולאים. */
export function gmailComposeUrl(input: MailInput): string {
  const params = new URLSearchParams({ view: 'cm', fs: '1', to: input.to, su: input.subject, body: input.body });
  // URLSearchParams מקודד רווח כ-'+'; Gmail מפענח גם '%20', שבטוח יותר לכל דפדפן
  return `https://mail.google.com/mail/?${params.toString().replace(/\+/g, '%20')}`;
}

export function mailtoUrl(input: MailInput): string {
  return `mailto:${encodeURIComponent(input.to)}?subject=${encodeURIComponent(
    input.subject,
  )}&body=${encodeURIComponent(input.body)}`;
}

/**
 * פותח מייל לשליחה. מחזיר false אם המשתמש סירב בדיאלוג האישור של אוצריא לפתיחת הקישור.
 * כשל אמיתי (הרשאה חסרה, אין דפדפן/תוכנת מייל) נזרק כשגיאה.
 *
 * הערה: feedback.sendEmail מחזיר הצלחה ברגע שמערכת ההפעלה קיבלה את קישור ה-mailto,
 * גם אם התוכנה המטפלת בו (למשל כרום בלי Gmail פעיל) לא פתחה בפועל חלון —
 * לכן ברירת המחדל היא Gmail ישירות.
 */
export async function sendMail(input: MailInput, client: MailClient = 'gmail'): Promise<boolean> {
  if (client === 'gmail') {
    const url = gmailComposeUrl(input);
    if (hasOtzaria()) {
      const ok = await callOtzaria<boolean>('app.openUrl', { url });
      return ok === true;
    }
    window.open(url, '_blank', 'noopener');
    return true;
  }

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
  window.location.href = mailtoUrl(input);
  return true;
}
