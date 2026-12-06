import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SendDialog } from '../../src/components/SendDialog';
import { ToastHost } from '../../src/components/Toast';
import { getExamMeta } from '../../src/data/localData';
import { settingsStore } from '../../src/state/settingsStore';
import { defaultHandlers, installFakeHost, type FakeHost } from '../helpers/host';
import { prepareExams, realWeek, resetStores, seedAnswer } from '../helpers/app';
import { readZipFromBlob } from '../helpers/zip';

let host: FakeHost;
let downloaded: { name: string; blob: Blob }[];

beforeAll(async () => {
  await prepareExams();
});

beforeEach(() => {
  host = installFakeHost(defaultHandlers());
  resetStores({ name: 'ישראל ישראלי', personalCode: '777', kollel: 'כולל א' });
  downloaded = [];
  const blobs: Blob[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => {
    blobs.push(b as Blob);
    return `blob:${blobs.length}`;
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloaded.push({ name: this.download, blob: blobs[blobs.length - 1] });
  });
});

const week = () => realWeek('issue-0240-w1');
const exam = () => getExamMeta('issue-0240');

/** פרטי המייל שנפתח ב-Gmail (ברירת המחדל) — מתוך הכתובת שנשלחה ל-app.openUrl. */
function gmailCalls(): { to: string; subject: string; body: string }[] {
  return host.callsTo('app.openUrl').map((c) => {
    const url = new URL(String(c.payload.url));
    return {
      to: url.searchParams.get('to') ?? '',
      subject: url.searchParams.get('su') ?? '',
      body: url.searchParams.get('body') ?? '',
    };
  });
}

function renderDialog(onClose = vi.fn()) {
  const utils = render(
    <>
      <ToastHost />
      <SendDialog week={week()} exam={exam()} onClose={onClose} />
    </>,
  );
  return { ...utils, onClose };
}

describe('SendDialog — מילוי אוטומטי', () => {
  it('ממלא שם, קוד וכולל מההגדרות', () => {
    renderDialog();
    expect(screen.getByText('שם פרטי ומשפחה')).toBeInTheDocument();
    expect(screen.getByDisplayValue('ישראל ישראלי')).toBeInTheDocument();
    expect(screen.getByDisplayValue('777')).toBeInTheDocument();
    expect(screen.getByDisplayValue('כולל א')).toBeInTheDocument();
  });

  it('מציג את מספר הגליון, הגימטריה ומספר הפרשיות', () => {
    renderDialog();
    const hint = screen.getByText(/גליון 240/);
    expect(hint).toHaveTextContent('ר"מ');
    expect(hint).toHaveTextContent(`${exam()!.parshiot.length} פרשיות`);
    expect(hint).toHaveTextContent(`פרשת ${week().parasha}`);
  });

  it('מונה שבועות שהושלמו בגליון', () => {
    seedAnswer('issue-0240-w1', { status: 'completed' });
    seedAnswer('issue-0240-w2', { status: 'completed' });
    seedAnswer('issue-0240-w3', { status: 'draft' });
    renderDialog();
    expect(screen.getByRole('spinbutton')).toHaveValue(2);
  });

  it('ללא שבועות שהושלמו — השדה ריק', () => {
    renderDialog();
    expect(screen.getByRole('spinbutton')).toHaveValue(null);
  });

  it('בחירה בנענו תשובות בכל השבועות ממלאת את מספר השבועות בגליון', () => {
    renderDialog();
    fireEvent.click(screen.getByRole('checkbox', { name: 'נענו תשובות בכל השבועות' }));
    expect(screen.getByRole('spinbutton')).toHaveValue(exam()!.weeksInIssue);
    expect(screen.getByRole('spinbutton')).toBeDisabled();
  });

  it('ללא גליון — שדות הגליון ריקים ואינו קורס', () => {
    render(<SendDialog week={week()} exam={null} onClose={vi.fn()} />);
    expect(screen.getByText(/פרשת/)).toBeInTheDocument();
  });
});

describe('SendDialog — שליחה', () => {
  // שליחה מתרחשת אחרי שנכתבו תשובות — קובץ התשובות כולל רק שבועות שנענו
  beforeEach(() => {
    seedAnswer('issue-0240-w1', { answerHtml: '<p>תשובתי</p>', answerText: 'תשובתי', status: 'completed' });
  });

  it('מוריד את קובץ התשובות ואת טופס הסימון, ופותח מייל', async () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));

    await waitFor(() => expect(downloaded).toHaveLength(2));
    expect(downloaded[0].name).toContain('תשובות עיון ההלכה');
    expect(downloaded[1].name).toBe('טופס סימון תשובות - גליון 240.docx');

    const answersDoc = (await readZipFromBlob(downloaded[0].blob)).find((e) => e.name === 'word/document.xml')!;
    expect(answersDoc.text).toContain('תשובתי');
    const formDoc = (await readZipFromBlob(downloaded[1].blob)).find((e) => e.name === 'word/document.xml')!;
    expect(formDoc.text).toContain('ישראל ישראלי');
    expect(formDoc.text).not.toMatch(/\{\{[A-Z_]+\}\}/);

    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('נושא המייל מציג גליון עברי, סוג תשובות, שם וקוד אישי', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    const { subject, to, body } = gmailCalls()[0];
    expect(subject).toBe('תשובות לגליון ר"מ, עיון ההלכה בלבד, מאת ישראל ישראלי, קוד אישי: 777');
    expect(to).toBe(settingsStore.get().settings.recipientEmail);
    expect(body).toContain('לצירוף:');
    expect(body).toContain('תשובות עיון ההלכה');
    expect(body).toContain('טופס סימון תשובות');
  });

  it('שומר שם/קוד/כולל שנערכו בדיאלוג להגדרות', async () => {
    renderDialog();
    fireEvent.change(screen.getByDisplayValue('ישראל ישראלי'), { target: { value: '  משה כהן  ' } });
    fireEvent.change(screen.getByDisplayValue('777'), { target: { value: ' 888 ' } });
    fireEvent.change(screen.getByDisplayValue('כולל א'), { target: { value: 'כולל ב' } });
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(settingsStore.get().settings.name).toBe('משה כהן'));
    expect(settingsStore.get().settings.personalCode).toBe('888');
    expect(settingsStore.get().settings.kollel).toBe('כולל ב');
  });

  it('מסמן פלפולא בטופס לפי התיבה', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('checkbox', { name: 'נענו גם תשובות לפלפולא' }));
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(downloaded).toHaveLength(2));
    const formDoc = (await readZipFromBlob(downloaded[1].blob)).find((e) => e.name === 'word/document.xml')!;
    expect(formDoc.text).toContain('☒ כן');
  });

  it('מציין עיון הפרשה בנושא המייל ובטופס לפי התיבה', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('checkbox', { name: 'נענו גם תשובות לעיון הפרשה' }));
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    const { subject } = gmailCalls()[0];
    expect(subject).toContain('עיון הפרשה ועיון ההלכה');
    await waitFor(() => expect(downloaded).toHaveLength(2));
    const formDoc = (await readZipFromBlob(downloaded[1].blob)).find((e) => e.name === 'word/document.xml')!;
    expect(formDoc.text).toContain('עיון הפרשה ועיון ההלכה');
  });

  it('מעביר צורת תשלום ומספר שבועות לטופס', async () => {
    renderDialog();
    fireEvent.change(screen.getByPlaceholderText('לדוגמה: נדרים פלוס'), { target: { value: 'נדרים פלוס' } });
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(downloaded).toHaveLength(2));
    const formDoc = (await readZipFromBlob(downloaded[1].blob)).find((e) => e.name === 'word/document.xml')!;
    expect(formDoc.text).toContain('נדרים פלוס');
    expect(formDoc.text).toContain('>3<');
  });

  it('שומר את התשובות לפני השליחה', async () => {
    const { updateAnswerContent } = await import('../../src/state/answersStore');
    updateAnswerContent(week(), '<p>טיוטה</p>', 'טיוטה');
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() =>
      expect(host.callsTo('storage.set').some((c) => c.payload.key === 'answers:v2')).toBe(true),
    );
  });

  it('מציג הודעה על מספר הקבצים שירדו', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('2 קבצים ירדו'));
  });

  it('קובץ התשובות כולל את כל שבועות הגליון שנענו, לא רק את השבוע הפעיל', async () => {
    seedAnswer('issue-0240-w2', { answerHtml: '<p>תשובת שבוע ב</p>', answerText: 'תשובת שבוע ב' });
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(downloaded).toHaveLength(2));
    const doc = (await readZipFromBlob(downloaded[0].blob)).find((e) => e.name === 'word/document.xml')!;
    expect(doc.text).toContain('תשובתי');
    expect(doc.text).toContain('תשובת שבוע ב');
    expect(doc.text).toContain(realWeek('issue-0240-w2').parasha);
  });

  it('שבועות שלא נענו אינם נכללים בקובץ התשובות', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(downloaded).toHaveLength(2));
    const doc = (await readZipFromBlob(downloaded[0].blob)).find((e) => e.name === 'word/document.xml')!;
    expect(doc.text).toContain(realWeek('issue-0240-w1').parasha);
    expect(doc.text).not.toContain(realWeek('issue-0240-w3').parasha);
  });

  it('כשל בהפקת טופס הסימון אינו מונע שליחה', async () => {
    const formDocx = await import('../../src/export/formDocx');
    vi.spyOn(formDocx, 'buildAnswerFormDocx').mockImplementation(() => {
      throw new Error('תבנית פגומה');
    });
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    expect(downloaded).toHaveLength(1);
  });

  it('כשל בפתיחת המייל מוצג יחד עם הקבצים שכבר נשמרו', async () => {
    host.fail('app.openUrl', 'error.permission_denied');
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('לא נפתח חלון מייל'));
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('טופס סימון תשובות - גליון 240.docx');
    expect(status).toHaveTextContent(settingsStore.get().settings.recipientEmail);
    expect(onClose).toHaveBeenCalled();
  });

  it('ללא גליון — נושא המייל אינו מכיל מספר גליון ריק', async () => {
    render(<SendDialog week={week()} exam={null} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    const { subject } = gmailCalls()[0];
    expect(subject.startsWith('תשובות, עיון ההלכה בלבד')).toBe(true);
  });

  it('כשל בייצוא התשובות אינו מונע שליחה', async () => {
    const ooxml = await import('../../src/export/ooxml');
    vi.spyOn(ooxml, 'htmlToOoxml').mockImplementation(() => {
      throw new Error('המרה נכשלה');
    });
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    const { body } = gmailCalls()[0];
    expect(body).not.toContain('קובץ התשובות שירד');
  });
});

describe('SendDialog — אופן פתיחת המייל', () => {
  beforeEach(() => {
    seedAnswer('issue-0240-w1', { answerHtml: '<p>תשובתי</p>', answerText: 'תשובתי', status: 'completed' });
  });

  it('ברירת המחדל: חלון כתיבה של Gmail, בלי חלון אישור לפני השמירה', async () => {
    renderDialog();
    expect(screen.getByRole('radio', { name: 'ב-Gmail (בדפדפן)' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    expect(String(host.callsTo('app.openUrl')[0].payload.url)).toMatch(/^https:\/\/mail\.google\.com\/mail\/\?view=cm&/);
    expect(host.callsTo('feedback.sendEmail')).toHaveLength(0);
    expect(host.callsTo('ui.showConfirm')).toHaveLength(0);
  });

  it('בחירה בתוכנת המייל פותחת דרך feedback.sendEmail ונשמרת בהגדרות', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('radio', { name: /בתוכנת המייל של המחשב/ }));
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(host.callsTo('feedback.sendEmail')).toHaveLength(1));
    expect(host.callsTo('app.openUrl')).toHaveLength(0);
    expect(settingsStore.get().settings.mailClient).toBe('system');
  });

  it('משתמש קיים עם כתובת שאינה Gmail ממשיך בתוכנת המייל כברירת מחדל', async () => {
    settingsStore.set((prev) => ({ settings: { ...prev.settings, senderEmail: 'r@walla.co.il' } }));
    renderDialog();
    expect(screen.getByRole('radio', { name: /בתוכנת המייל של המחשב/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(host.callsTo('feedback.sendEmail')).toHaveLength(1));
    expect(host.callsTo('app.openUrl')).toHaveLength(0);
  });

  it('בחירה שמורה גוברת על כתובת המייל', () => {
    settingsStore.set((prev) => ({ settings: { ...prev.settings, senderEmail: 'r@walla.co.il', mailClient: 'gmail' } }));
    renderDialog();
    expect(screen.getByRole('radio', { name: 'ב-Gmail (בדפדפן)' })).toBeChecked();
  });

  it('timeout של אוצריא מוצג בהסבר בעברית ולא בהודעה הגולמית', async () => {
    host.fail('app.openUrl', 'error.timeout', 'Request timed out');
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('חלון האישור של אוצריא'));
    expect(screen.getByRole('status')).not.toHaveTextContent('Request timed out');
  });

  it('סירוב בדיאלוג האישור של אוצריא מוצג כביטול ולא כהצלחה', async () => {
    host.on('app.openUrl', () => false);
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('פתיחת המייל בוטלה'));
  });

  it('חוסר הרשאה מוצג בהסבר ברור', async () => {
    host.fail('app.openUrl', 'permission_denied', 'Permission denied: app.open_url');
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('אין הרשאה לפתוח את המייל'));
  });
});

describe('SendDialog — סגירה ונגישות', () => {
  it('כפתור הסגירה וכפתור הביטול קוראים ל-onClose', () => {
    const first = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'סגור' }));
    expect(first.onClose).toHaveBeenCalled();
    first.unmount();

    const second = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
    expect(second.onClose).toHaveBeenCalled();
  });

  it('לחיצה על הרקע סוגרת, לחיצה על הפאנל לא', () => {
    const { container, onClose } = renderDialog();
    fireEvent.click(container.querySelector('.overlay-panel')!);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('.overlay-scrim')!);
    expect(onClose).toHaveBeenCalled();
  });

  it('בזמן שליחה הכפתורים מנוטרלים', async () => {
    let release: (v: unknown) => void = () => {};
    host.on('app.openUrl', () => {
      // מעכב את השליחה כדי לבדוק את מצב "שולח…"
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /שולח…/ })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'ביטול' })).toBeDisabled();
    release(true);
  });
});

describe('SendDialog — שליחה ללא תשובות', () => {
  it('מדווח על כשל בייצוא התשובות אך ממשיך בטופס ובמייל', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /שלח/ }));

    await waitFor(() => expect(downloaded).toHaveLength(1));
    expect(downloaded[0].name).toContain('טופס סימון תשובות');
    await waitFor(() => expect(gmailCalls()).toHaveLength(1));
    const { body } = gmailCalls()[0];
    expect(body).not.toContain('תשובות עיון ההלכה');
  });

  it('Escape סוגר את הדיאלוג', () => {
    const { onClose } = renderDialog();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
