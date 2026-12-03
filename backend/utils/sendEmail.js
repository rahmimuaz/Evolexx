import nodemailer from 'nodemailer';
import { Resend } from 'resend';

// --- Strategy: Use Resend (HTTP) if available, fallback to Gmail (SMTP) ---

let resend = null;
let transporter = null;
let emailMethod = null;

const EMAIL_USER = process.env.ALERT_EMAIL_USER || process.env.EMAIL_USER;
const EMAIL_PASS = process.env.ALERT_EMAIL_PASS || process.env.EMAIL_PASS;

// Priority 1: Resend (HTTP API — works on Railway/cloud platforms that block SMTP)
if (process.env.DISABLE_EMAIL !== 'true' && process.env.RESEND_API_KEY) {
  resend = new Resend(process.env.RESEND_API_KEY);
  emailMethod = 'resend';
  console.log('✅ Email service initialized (Resend HTTP API)');
}
// Priority 2: Gmail via Nodemailer (SMTP — works locally)
else if (process.env.DISABLE_EMAIL !== 'true' && EMAIL_USER && EMAIL_PASS) {
  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: EMAIL_USER, pass: EMAIL_PASS },
  });
  emailMethod = 'nodemailer';
  console.log('Email service initialized.');
} else {
  console.warn('⚠️ Email service not configured. Set RESEND_API_KEY or ALERT_EMAIL_USER/ALERT_EMAIL_PASS');
}

const getFromEmail = () => {
  if (emailMethod === 'resend') {
    return process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
  }
  return `"Evolexx Store" <${EMAIL_USER}>`;
};

export const sendEmail = async (to, subject, htmlContent, { required = false } = {}) => {
  if (process.env.DISABLE_EMAIL === 'true') {
    if (required) throw Object.assign(new Error('Email verification is unavailable.'), { statusCode: 503 });
    return;
  }

  if (!to || !to.includes('@')) {
    if (required) throw Object.assign(new Error('Invalid verification recipient.'), { statusCode: 400 });
    return;
  }

  if (!emailMethod) {
    if (required) throw Object.assign(new Error('Email verification is unavailable.'), { statusCode: 503 });
    return;
  }

  try {
    if (emailMethod === 'resend') {
      const { error } = await resend.emails.send({
        from: getFromEmail(),
        to,
        subject,
        html: htmlContent,
      });
      if (error) throw new Error('Email delivery failed.');
    } else {
      await transporter.sendMail({
        from: getFromEmail(),
        to,
        subject,
        html: htmlContent,
      });
    }

  } catch (error) {
    console.error('Email delivery failed.');
    if (required) throw Object.assign(new Error('Email verification is unavailable. Please retry later.'), { statusCode: 503 });
  }
};
