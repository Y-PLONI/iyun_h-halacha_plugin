import { describe, expect, it, vi } from 'vitest';
import { describeMailError, gmailComposeUrl, resolveMailClient, sendMail } from '../../src/otzaria/mail';
import { installFakeHost } from '../helpers/host';

/** window.location.href אינו ניתן לכתיבה ב-jsdom — מחליפים את האובייקט. */
function captureLocation(): { href: string } {
  const fake = { href: '' };
  Object.defineProperty(window, 'location', { value: fake, writable: true, configurable: true });
  return fake;
}

const input = { to: 'a@b.co.il', subject: 'נושא', body: 'גוף ההודעה' };

describe('sendMail — תוכנת המייל של המחשב (system)', () => {
  it('שולח דרך feedback.sendEmail כשיש host', async () => {
    const host = installFakeHost({ 'feedback.sendEmail': true });
    const loc = captureLocation();
    await expect(sendMail(input, 'system')).resolves.toBe(true);
    expect(host.callsTo('feedback.sendEmail')[0].payload).toEqual({
      to: 'a@b.co.il',
      subject: 'נושא',
      body: 'גוף ההודעה',
      includeSystemInfo: false,
    });
    expect(loc.href).toBe('');
  });

  it('לא נופל בשקט ל-mailto כשה-host מחזיר false', async () => {
    installFakeHost({ 'feedback.sendEmail': false });
    const loc = captureLocation();
    await expect(sendMail(input, 'system')).rejects.toThrow('לא אישרה את שליחת המייל');
    expect(loc.href).toBe('');
  });

  it('מציג כשל host במקום להפנות את ה-WebView ל-mailto', async () => {
    const host = installFakeHost();
    host.fail('feedback.sendEmail', 'error.permission_denied');
    const loc = captureLocation();
    await expect(sendMail(input, 'system')).rejects.toThrow('error.permission_denied');
    expect(loc.href).toBe('');
  });

  it('נופל ל-mailto ללא host', async () => {
    const loc = captureLocation();
    await expect(sendMail(input, 'system')).resolves.toBe(true);
    expect(loc.href).toBe(
      `mailto:${encodeURIComponent('a@b.co.il')}?subject=${encodeURIComponent('נושא')}&body=${encodeURIComponent('גוף ההודעה')}`,
    );
  });

  it('מקודד תווים מיוחדים ושורות בגוף ההודעה', async () => {
    const loc = captureLocation();
    await sendMail({ to: 'x@y.z', subject: 'א&ב', body: 'שורה 1\nשורה 2' }, 'system');
    expect(loc.href).toContain(encodeURIComponent('א&ב'));
    expect(loc.href).toContain('%0A');
    expect(loc.href).not.toContain('\n');
  });

  it('חריגה מה-bridge מוצגת ככשל ואינה מפנה את ה-WebView ל-mailto', async () => {
    const host = installFakeHost();
    host.throws('feedback.sendEmail', new Error('crash'));
    const loc = captureLocation();
    await expect(sendMail(input, 'system')).rejects.toThrow('crash');
    expect(loc.href).toBe('');
    expect(vi.mocked(window.Otzaria.call)).toHaveBeenCalled();
  });
});

describe('sendMail — Gmail (ברירת המחדל)', () => {
  it('פותח את חלון הכתיבה של Gmail דרך app.openUrl', async () => {
    const host = installFakeHost({ 'app.openUrl': true });
    const loc = captureLocation();
    await expect(sendMail(input)).resolves.toBe(true);
    expect(host.callsTo('feedback.sendEmail')).toHaveLength(0);
    const url = new URL(String(host.callsTo('app.openUrl')[0].payload.url));
    expect(url.origin + url.pathname).toBe('https://mail.google.com/mail/');
    expect(url.searchParams.get('view')).toBe('cm');
    expect(url.searchParams.get('to')).toBe('a@b.co.il');
    expect(url.searchParams.get('su')).toBe('נושא');
    expect(url.searchParams.get('body')).toBe('גוף ההודעה');
    expect(loc.href).toBe('');
  });

  it('מחזיר false כשהמשתמש סירב לפתיחת הקישור בדיאלוג של אוצריא', async () => {
    installFakeHost({ 'app.openUrl': false });
    await expect(sendMail(input)).resolves.toBe(false);
  });

  it('כשל הרשאה נזרק כשגיאה', async () => {
    const host = installFakeHost();
    host.fail('app.openUrl', 'permission_denied', 'Permission denied: app.open_url');
    await expect(sendMail(input)).rejects.toThrow('permission_denied');
  });

  it('מקודד רווחים, שורות ותווים מיוחדים בלי "+"', () => {
    const url = gmailComposeUrl({ to: 'x@y.z', subject: 'א + ב', body: 'שורה 1\nשורה 2 & עוד' });
    expect(url).not.toMatch(/[ \n]/);
    expect(url).toContain('%20');
    const parsed = new URL(url);
    expect(parsed.searchParams.get('su')).toBe('א + ב');
    expect(parsed.searchParams.get('body')).toBe('שורה 1\nשורה 2 & עוד');
  });

  it('מחוץ לאוצריא פותח חלון דפדפן חדש', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await expect(sendMail(input)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith(expect.stringContaining('https://mail.google.com/mail/?view=cm'), '_blank', 'noopener');
  });
});

describe('resolveMailClient', () => {
  it('בחירה שמורה גוברת על כתובת המייל', () => {
    expect(resolveMailClient({ mailClient: 'system', senderEmail: 'a@gmail.com' })).toBe('system');
    expect(resolveMailClient({ mailClient: 'gmail', senderEmail: 'a@walla.co.il' })).toBe('gmail');
  });

  it('ללא בחירה: כתובת Gmail פותחת ב-Gmail', () => {
    expect(resolveMailClient({ senderEmail: 'a@gmail.com' })).toBe('gmail');
    expect(resolveMailClient({ senderEmail: ' A@GoogleMail.COM ' })).toBe('gmail');
  });

  it('ללא בחירה: כתובת אחרת פותחת בתוכנת המייל, כמו לפני השינוי', () => {
    expect(resolveMailClient({ senderEmail: 'a@walla.co.il' })).toBe('system');
    expect(resolveMailClient({ senderEmail: 'a@outlook.com' })).toBe('system');
  });

  it('ללא בחירה וללא כתובת (או כתובת חלקית): Gmail', () => {
    expect(resolveMailClient({})).toBe('gmail');
    expect(resolveMailClient({ senderEmail: '' })).toBe('gmail');
    expect(resolveMailClient({ senderEmail: 'abc' })).toBe('gmail');
  });

  it('ערך שמור לא מוכר מטופל כאילו לא נבחר', () => {
    expect(resolveMailClient({ mailClient: 'x' as never, senderEmail: 'a@walla.co.il' })).toBe('system');
  });
});

describe('describeMailError', () => {
  const err = (m: string) => new Error(m);

  it('חוסר הרשאה', () => {
    expect(describeMailError(err('permission_denied: Permission denied: app.open_url'), 'gmail')).toContain('אין הרשאה');
  });

  it('timeout של אוצריא בזמן שדיאלוג האישור פתוח', () => {
    expect(describeMailError(err('error.timeout: Request timed out'), 'gmail')).toContain('חלון האישור');
  });

  it('דיאלוג אחר פתוח', () => {
    expect(describeMailError(err('error.forbidden: A system dialog is already open'), 'gmail')).toContain('חלון אחר');
  });

  it('גרסת אוצריא ישנה מציעה את האפשרות השנייה', () => {
    const msg = describeMailError(err('error.unknown_method: app.openUrl'), 'gmail');
    expect(msg).toContain('אינה תומכת');
    expect(msg).toContain('בתוכנת המייל של המחשב');
  });

  it('כשל בפתיחה מציע את האפשרות השנייה', () => {
    expect(describeMailError(err('error.internal: failed to open URL'), 'gmail')).toContain('בתוכנת המייל של המחשב');
    expect(describeMailError(err('error.internal: Failed to open email client: x'), 'system')).toContain('לא נמצאה במחשב תוכנת מייל');
    expect(describeMailError(err('error.internal: Failed to open email client: x'), 'system')).toContain('ב-Gmail');
  });

  it('הודעה בעברית שאינה קוד אוצריא מוצגת כמו שהיא', () => {
    expect(describeMailError(err('אוצריא לא אישרה את שליחת המייל.'), 'system')).toBe('אוצריא לא אישרה את שליחת המייל.');
    expect(describeMailError(undefined, 'gmail')).toBe('שגיאה לא ידועה');
  });
});
