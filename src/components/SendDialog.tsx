// דיאלוג מילוי לפני שליחה: ממלא אוטומטית מה שידוע (שם, קוד, גליון, פרשיות, שבועות
// שנענו), ומאפשר להשלים/לאשר את שאר השדות (כולל, צורת תשלום, פלפולא). בעת שליחה:
// מייצא את קובץ התשובות של כל הגליון + טופס סימון התשובות הממולא (דיאלוג שמירה לכל קובץ),
// ופותח מייל. התשובות נשלחות בקובץ אחד, בהתאם לדרישת המערכת.

import { useMemo, useState } from 'react';
import type { ExamEntry, ScheduleWeek } from '../data/types';
import { useSettings, updateSettings } from '../state/settingsStore';
import { getWeeksForIssue } from '../data/localData';
import { getAnswer, saveAnswersNow } from '../state/answersStore';
import { exportIssueDocx } from '../export/docx';
import { saveBlobAs, describeOutcome, type SaveOutcome } from '../export/saveFile';
import { buildAnswerFormDocx, toGematria, type FormFieldValues } from '../export/formDocx';
import { sendMail, type MailClient } from '../otzaria/mail';
import { toast } from './Toast';
import { Icon } from './Icon';
import { useEscape } from './useEscape';

interface Props {
  week: ScheduleWeek;
  exam: ExamEntry | null;
  onClose: () => void;
}

/** מספר הגליון בגימטריה — מתוך כותרת הגליון אם קיימת, אחרת מחושב. */
function issueGematria(exam: ExamEntry | null): string {
  const m = exam?.title?.match(/גליון\s+(.+?)\s*$/);
  if (m) return m[1].trim();
  return exam ? toGematria(exam.issueNumber) : '';
}

export function SendDialog({ week, exam, onClose }: Props) {
  const settings = useSettings();
  const todayLabel = new Date().toLocaleDateString('he-IL');

  // שבועות הגליון — מקור גם לספירת "שבועות שנענו" וגם לקובץ התשובות המצורף
  const issueWeeks = useMemo(() => (exam ? getWeeksForIssue(exam.issueId) : [week]), [exam, week]);

  // ספירת שבועות שנענו (סטטוס "הושלם") בגליון
  const completedWeeks = useMemo(
    () => issueWeeks.filter((w) => getAnswer(w.weekId)?.status === 'completed').length,
    [issueWeeks],
  );

  const parshiotCount = exam?.parshiot?.length ?? exam?.weeksInIssue ?? '';
  const gematria = issueGematria(exam);

  const [name, setName] = useState(settings.name);
  const [code, setCode] = useState(settings.personalCode);
  const [kollel, setKollel] = useState(settings.kollel);
  const [payment, setPayment] = useState('');
  const [pilpula, setPilpula] = useState(false);
  const [answeredParsha, setAnsweredParsha] = useState(false);
  const [mailClient, setMailClient] = useState<MailClient>(settings.mailClient ?? 'gmail');
  const [weeks, setWeeks] = useState(String(completedWeeks || ''));
  const [allWeeksAnswered, setAllWeeksAnswered] = useState(false);
  const weeksValue = allWeeksAnswered ? String(issueWeeks.length) : weeks;
  const [sending, setSending] = useState(false);
  // לא סוגרים באמצע שליחה (דיאלוגי השמירה פתוחים)
  useEscape(onClose, !sending);

  const handleSend = async () => {
    setSending(true);
    try {
      // שמירת הערכים הקבועים בהגדרות (כולל נשמר; שם/קוד מתעדכנים אם נערכו)
      updateSettings({ name: name.trim(), personalCode: code.trim(), kollel: kollel.trim(), mailClient });
      // שמירה לאחסון ברקע — לא ממתינים לה כדי שדיאלוג שמירת הקובץ ייפתח סמוך ללחיצה
      void saveAnswersNow();

      // 1) קובץ התשובות — כל שבועות הגליון בקובץ אחד, כפי שנדרש לשליחה
      let answersOutcome: SaveOutcome | null = null;
      try {
        answersOutcome = await exportIssueDocx(
          {
            weeks: issueWeeks,
            settings: { ...settings, name: name.trim(), personalCode: code.trim() },
            issueTitle: exam?.title ?? 'עיון ההלכה',
            hebrewMonth: exam?.hebrewMonth ?? '',
            dateLabel: todayLabel,
          },
          exam?.issueNumber ?? 0,
        );
      } catch (e) {
        toast('שגיאה בייצוא קובץ התשובות: ' + (e instanceof Error ? e.message : ''));
      }

      // 2) טופס סימון התשובות הממולא
      let formOutcome: SaveOutcome | null = null;
      try {
        const values: FormFieldValues = {
          name: name.trim(),
          code: code.trim(),
          kollel: kollel.trim(),
          issue: gematria,
          parshiot: parshiotCount,
          weeks: weeksValue.trim() || String(completedWeeks),
          payment: payment.trim(),
          pilpula,
          answeredParsha,
        };
        const blob = buildAnswerFormDocx(values);
        formOutcome = await saveBlobAs(
          blob,
          `טופס סימון תשובות - גליון ${exam?.issueNumber ?? ''}.docx`,
          'שמירת טופס סימון התשובות',
        );
      } catch (e) {
        toast('שגיאה בהפקת טופס הסימון: ' + (e instanceof Error ? e.message : ''));
      }

      // 3) פתיחת המייל
      const subject = [
        gematria ? `תשובות לגליון ${gematria}` : 'תשובות',
        answeredParsha ? 'עיון הפרשה ועיון ההלכה' : 'עיון ההלכה בלבד',
        `מאת ${name.trim() || 'ללא שם'}`,
        `קוד אישי: ${code.trim() || '—'}`,
      ].join(', ');

      // מצרפים להנחיה רק קבצים שנשמרו/ירדו בפועל (לא כאלה שהמשתמש ביטל או שנכשלו)
      const kept = (o: SaveOutcome | null) => (o && o.status !== 'cancelled' ? o : null);
      const answersKept = kept(answersOutcome);
      const formKept = kept(formOutcome);
      const where = (o: SaveOutcome) =>
        o.status === 'saved' ? 'ששמרת' : 'שירד לתיקיית ההורדות';
      const attachLines = [
        answersKept ? `• צרף את קובץ התשובות ${where(answersKept)} (${answersKept.filename}).` : '',
        formKept ? `• צרף את טופס סימון התשובות ${where(formKept)} (${formKept.filename}).` : '',
      ].filter(Boolean);

      const body = [
        'שלום רב,',
        '',
        'מצורפות תשובותיי לעיון ההלכה.',
        '',
        'לצירוף:',
        ...attachLines,
        '',
        'לבקשת טופס סימון תשובות ריק: iyun1@iyun.co.il',
        '',
        name.trim() ? `בברכה,\n${name.trim()}` : 'בברכה,',
      ].join('\n');

      let mailOpened = false;
      let mailError = '';
      try {
        mailOpened = await sendMail({ to: settings.recipientEmail, subject, body }, mailClient);
        if (!mailOpened) mailError = 'פתיחת המייל בוטלה.';
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'שגיאה לא ידועה';
        mailError = /permission/i.test(msg)
          ? 'לתוסף אין הרשאה לפתוח את המייל. יש לאשר את ההרשאה בהגדרות התוספים של אוצריא.'
          : msg;
      }

      const outcomes = [answersOutcome, formOutcome].filter((o): o is SaveOutcome => !!o);
      const kept2 = outcomes.filter((o) => o.status !== 'cancelled');
      if (!mailOpened) {
        // הקבצים כבר נשמרו — מציינים זאת, כדי שהמשתמש ישלח אותם ידנית
        const saved = kept2.length
          ? ` ${kept2.map(describeOutcome).join(' · ')} — שלח אותם ידנית אל ${settings.recipientEmail}.`
          : '';
        toast(`לא נפתח חלון מייל: ${mailError}${saved}`);
      } else if (kept2.length === 0) {
        toast(outcomes.length ? 'הקבצים לא נשמרו — נפתח חלון מייל ללא קבצים לצירוף.' : 'נפתח חלון מייל.');
      } else if (kept2.every((o) => o.status === 'saved')) {
        toast(`${kept2.length} קבצים נשמרו — צרף אותם למייל שנפתח.`);
      } else if (kept2.every((o) => o.status === 'downloaded')) {
        toast(`${kept2.length} קבצים ירדו לתיקיית ההורדות — צרף אותם למייל שנפתח.`);
      } else {
        toast(kept2.map(describeOutcome).join(' · ') + ' — צרף למייל שנפתח.');
      }
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="overlay-scrim" onClick={sending ? undefined : onClose}>
      <div className="overlay-panel" role="dialog" aria-modal="true" aria-labelledby="send-title" onClick={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <h2 id="send-title">שליחת תשובות במייל</h2>
          <button className="icon-btn square" title="סגור" aria-label="סגור" onClick={onClose} disabled={sending}>
            <Icon name="dismiss" />
          </button>
        </div>

        <p className="hint">
          הפרטים הידועים מולאו אוטומטית. השלם את החסר ולחץ "שלח" — קובץ התשובות (כל
          שבועות הגליון שנענו) וטופס סימון התשובות הממולא יישמרו (ייפתח דיאלוג "שמירה" לכל קובץ),
          וייפתח חלון מייל לצירופם — ב-Gmail או בתוכנת המייל, לפי הבחירה למטה.
        </p>

        <div className="field">
          <label htmlFor="send-name">שם פרטי ומשפחה</label>
          <input id="send-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="send-code">קוד אישי</label>
          <input id="send-code" className="input" value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="send-kollel">כולל</label>
          <input id="send-kollel" className="input" value={kollel} onChange={(e) => setKollel(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="send-payment">צורת התשלום על הגליון</label>
          <input
            id="send-payment"
            className="input"
            value={payment}
            placeholder="לדוגמה: נדרים פלוס"
            onChange={(e) => setPayment(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="send-weeks">מספר שבועות שנענו</label>
          {/* השדה והתיבה באותה שורה — שיהיה ברור שהתיבה ממלאת את מספר השבועות */}
          <div className="weeks-row">
            <input
              id="send-weeks"
              className="input"
              type="number"
              min={0}
              value={weeksValue}
              disabled={allWeeksAnswered}
              onChange={(e) => setWeeks(e.target.value)}
            />
            <label className="check-row">
              <input
                type="checkbox"
                checked={allWeeksAnswered}
                onChange={(e) => setAllWeeksAnswered(e.target.checked)}
              />
              <span>נענו תשובות בכל השבועות</span>
            </label>
          </div>
        </div>
        <label className="check-row">
          <input type="checkbox" checked={pilpula} onChange={(e) => setPilpula(e.target.checked)} />
          <span>נענו גם תשובות לפלפולא</span>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={answeredParsha}
            onChange={(e) => setAnsweredParsha(e.target.checked)}
          />
          <span>נענו גם תשובות לעיון הפרשה</span>
        </label>
        <p className="hint">
          אם נענו תשובות גם לעיון הפרשה, יש למלא את פרטיהן בקובץ הוורד ולצרף למייל את קובץ התשובות שכתבת.
        </p>

        <fieldset className="field mail-client">
          <legend>פתיחת המייל</legend>
          <label className="check-row">
            <input
              type="radio"
              name="mail-client"
              checked={mailClient === 'gmail'}
              onChange={() => setMailClient('gmail')}
            />
            <span>ב-Gmail (בדפדפן)</span>
          </label>
          <label className="check-row">
            <input
              type="radio"
              name="mail-client"
              checked={mailClient === 'system'}
              onChange={() => setMailClient('system')}
            />
            <span>בתוכנת המייל של המחשב (Outlook וכדומה)</span>
          </label>
        </fieldset>

        <p className="hint">
          גליון {exam?.issueNumber ?? ''} ({gematria}) · {parshiotCount} פרשיות · פרשת {week.parasha}
        </p>

        <div className="row">
          <button className="btn-primary" onClick={() => void handleSend()} disabled={sending}>
            <Icon name="mail" size="1em" /> {sending ? 'שולח…' : 'שלח'}
          </button>
          <button className="btn-secondary" onClick={onClose} disabled={sending}>
            ביטול
          </button>
        </div>
      </div>
    </div>
  );
}
