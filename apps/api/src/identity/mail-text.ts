import type { NoticeType } from '../notifications/notifications';

type Text = { subject: string; text: string };
interface Visit { salon: string; at: Date; zone: string; services: string[]; link: string }
const when = (d: Date, zone: string, tag: string) => new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone }).format(d);
const EN = (d: Date, z: string) => when(d, z, 'en-GB');
const UR = (d: Date, z: string) => when(d, z, 'ur-PK-u-nu-latn');

const en = {
  verify: (code: string): Text => ({
    subject: `${code} is your verification code`,
    text: `Enter ${code} to confirm your email. The code works for 15 minutes.\n\nIf you did not sign up, ignore this email.`,
  }),
  reset: (link: string): Text => ({
    subject: 'Reset your password',
    text: `Open this link to set a new password. It works for 30 minutes.\n${link}\n\nIf you did not ask for this, ignore this email. Your password has not changed.`,
  }),
  invite: (business: string, link: string): Text => ({
    subject: `Join ${business}`,
    text: `You have been invited to work in ${business}. Sign up or sign in with this email address, then accept:\n${link}\n\nThe invitation works for 7 days.`,
  }),
  booked: (v: Visit, pending: boolean): Text => ({
    subject: pending ? `${v.salon} received your request` : `Booked at ${v.salon}`,
    text: `${v.services.join(', ')}\n${EN(v.at, v.zone)}\n\n${pending ? 'The salon will confirm this time.\n\n' : ''}Move or cancel here:\n${v.link}`,
  }),
  reminder: (v: Visit): Text => ({
    subject: `Your appointment at ${v.salon}`,
    text: `${v.services.join(', ')}\n${EN(v.at, v.zone)}\n\nNeed to change it?\n${v.link}`,
  }),
  billing: (type: NoticeType, salon: string, date: Date | undefined, zone: string, link: string): Text => {
    const day = date ? EN(date, zone) : '';
    const all: Partial<Record<NoticeType, [string, string]>> = {
      'trial.ending': [`The free trial for ${salon} ends soon`, `It ends on ${day}. Choose a plan to keep taking bookings.`],
      'trial.ended': [`The free trial for ${salon} has ended`, 'Bookings are paused. Your data is safe. Choose a plan to continue.'],
      'invoice.created': [`Renewal invoice for ${salon}`, `Your plan runs until ${day}. The invoice for the next period is ready.`],
      'subscription.active': [`Payment received for ${salon}`, `Thank you. Your plan runs until ${day}.`],
      'subscription.payment_failed': [`Payment failed for ${salon}`, 'We could not collect the payment. You can keep working for now. Please pay to avoid an interruption.'],
      'subscription.grace': [`Payment is due for ${salon}`, `Your plan period has ended. You can keep working until ${day}. Please pay before then.`],
      'subscription.ended': [`The plan for ${salon} has ended`, 'Bookings are paused. Your data is safe. Choose a plan to continue.'],
      'account.changed': [`Account update for ${salon}`, 'The status of your salon account has changed. Sign in to see the details.'],
    };
    const [subject, body] = all[type] ?? [salon, ''];
    return { subject, text: `${body}\n\n${link}` };
  },
};

const ur: typeof en = {
  verify: (code) => ({
    subject: `آپ کا تصدیقی کوڈ ${code}`,
    text: `اپنی ای میل کی تصدیق کے لیے ${code} درج کریں۔ یہ کوڈ 15 منٹ تک کارآمد ہے۔\n\nاگر آپ نے اکاؤنٹ نہیں بنایا تو اس ای میل کو نظر انداز کر دیں۔`,
  }),
  reset: (link) => ({
    subject: 'اپنا پاس ورڈ دوبارہ سیٹ کریں',
    text: `نیا پاس ورڈ سیٹ کرنے کے لیے یہ لنک کھولیں۔ یہ 30 منٹ تک کارآمد ہے۔\n${link}\n\nاگر یہ درخواست آپ نے نہیں کی تو اس ای میل کو نظر انداز کر دیں۔ آپ کا پاس ورڈ تبدیل نہیں ہوا۔`,
  }),
  invite: (business, link) => ({
    subject: `${business} میں شامل ہوں`,
    text: `آپ کو ${business} میں کام کرنے کی دعوت دی گئی ہے۔ اسی ای میل سے اکاؤنٹ بنائیں یا سائن اِن کریں، پھر دعوت قبول کریں:\n${link}\n\nیہ دعوت 7 دن تک کارآمد ہے۔`,
  }),
  booked: (v, pending) => ({
    subject: pending ? `${v.salon} کو آپ کی درخواست مل گئی` : `${v.salon} میں آپ کی بکنگ ہو گئی`,
    text: `${v.services.join('، ')}\n${UR(v.at, v.zone)}\n\n${pending ? 'سیلون اس وقت کی تصدیق کرے گا۔\n\n' : ''}وقت بدلنے یا منسوخ کرنے کے لیے:\n${v.link}`,
  }),
  reminder: (v) => ({ subject: `${v.salon} میں آپ کی اپائنٹمنٹ`, text: `${v.services.join('، ')}\n${UR(v.at, v.zone)}\n\nتبدیلی چاہتے ہیں؟\n${v.link}` }),
  billing: (type, salon, date, zone, link) => {
    const day = date ? UR(date, zone) : '';
    const all: Partial<Record<NoticeType, [string, string]>> = {
      'trial.ending': [`${salon} کی مفت آزمائش ختم ہونے والی ہے`, `یہ ${day} کو ختم ہو گی۔ بکنگ جاری رکھنے کے لیے پلان چنیں۔`],
      'trial.ended': [`${salon} کی مفت آزمائش ختم ہو گئی`, 'بکنگ رکی ہوئی ہے۔ آپ کا ڈیٹا محفوظ ہے۔ جاری رکھنے کے لیے پلان چنیں۔'],
      'invoice.created': [`${salon} کی تجدید کا انوائس`, `آپ کا پلان ${day} تک ہے۔ اگلی مدت کا انوائس تیار ہے۔`],
      'subscription.active': [`${salon} کی ادائیگی مل گئی`, `شکریہ۔ آپ کا پلان ${day} تک ہے۔`],
      'subscription.payment_failed': [`${salon} کی ادائیگی نہیں ہو سکی`, 'ادائیگی وصول نہیں ہو سکی۔ آپ فی الحال کام جاری رکھ سکتے ہیں۔ رکاوٹ سے بچنے کے لیے ادائیگی کریں۔'],
      'subscription.grace': [`${salon} کی ادائیگی باقی ہے`, `آپ کے پلان کی مدت ختم ہو گئی۔ آپ ${day} تک کام جاری رکھ سکتے ہیں۔ اس سے پہلے ادائیگی کریں۔`],
      'subscription.ended': [`${salon} کا پلان ختم ہو گیا`, 'بکنگ رکی ہوئی ہے۔ آپ کا ڈیٹا محفوظ ہے۔ جاری رکھنے کے لیے پلان چنیں۔'],
      'account.changed': [`${salon} کے اکاؤنٹ میں تبدیلی`, 'آپ کے سیلون اکاؤنٹ کی حالت بدل گئی ہے۔ تفصیل کے لیے سائن اِن کریں۔'],
    };
    const [subject, body] = all[type] ?? [salon, ''];
    return { subject, text: `${body}\n\n${link}` };
  },
};

export const messages = (locale: string) => (locale === 'ur' ? ur : en);
