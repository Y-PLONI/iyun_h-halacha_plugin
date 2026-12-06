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

/** דומיינים שהמייל בהם מנוהל ב-Gmail גם בלי הגדרה מפורשת. */
const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * אופן פתיחת המייל כשהמשתמש עוד לא בחר בדיאלוג השליחה.
 *
 * mailClient נשמר בהגדרות רק אחרי שליחה, ולכן משתמש קיים (שעבד עד כה עם mailto)
 * מגיע לכאן בלי ערך. כתובת "המייל שלי" שהוזנה בהגדרות מכריעה: כתובת Gmail
 * פותחת ב-Gmail, וכתובת אחרת פותחת בתוכנת המייל (Outlook וכדומה), כמו קודם.
 * בלי כתובת: Gmail, כי mailto מדווח הצלחה גם כשלא נפתח שום חלון.
 */
export function resolveMailClient(settings: { mailClient?: MailClient; senderEmail?: string }): MailClient {
  if (settings.mailClient === 'gmail' || settings.mailClient === 'system') return settings.mailClient;
  const domain = (settings.senderEmail ?? '').trim().toLowerCase().split('@')[1];
  if (!domain) return 'gmail';
  return GMAIL_DOMAINS.has(domain) ? 'gmail' : 'system';
}

/**
 * הודעה ברורה בעברית לשגיאה שנזרקה מ-sendMail. השגיאות של אוצריא מגיעות
 * בצורה `<code>: <message>` באנגלית (ראו callOtzaria), ולכן ממפים לפי הקוד.
 */
export function describeMailError(e: unknown, client: MailClient): string {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  const other = client === 'gmail' ? 'בתוכנת המייל של המחשב' : 'ב-Gmail';
  if (/permission_denied/i.test(msg)) {
    return 'לתוסף אין הרשאה לפתוח את המייל. יש לאשר את ההרשאה בהגדרות התוספים של אוצריא.';
  }
  if (/error\.timeout/i.test(msg)) {
    return 'חלון האישור של אוצריא נשאר פתוח זמן רב מדי. אם אישרת אותו בינתיים, המייל נפתח; אחרת אפשר לנסות שוב.';
  }
  if (/error\.forbidden/i.test(msg) && /dialog/i.test(msg)) {
    return 'חלון אחר של אוצריא פתוח כרגע. יש לסגור אותו ולנסות שוב.';
  }
  if (/error\.unknown_method/i.test(msg)) {
    return `גרסת אוצריא המותקנת אינה תומכת בפתיחת המייל בדרך זו. אפשר לבחור לפתוח ${other}, או לעדכן את אוצריא.`;
  }
  if (/error\.(internal|forbidden)/i.test(msg)) {
    return client === 'gmail'
      ? `לא ניתן היה לפתוח את Gmail בדפדפן. אפשר לבחור לפתוח ${other}.`
      : `לא נמצאה במחשב תוכנת מייל שפותחת את הקישור. אפשר לבחור לפתוח ${other}.`;
  }
  return msg || 'שגיאה לא ידועה';
}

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
