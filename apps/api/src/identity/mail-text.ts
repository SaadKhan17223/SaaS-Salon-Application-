type Text = { subject: string; text: string };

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
};

export const messages = (locale: string) => (locale === 'ur' ? ur : en);
