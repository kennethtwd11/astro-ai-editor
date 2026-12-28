import nodemailer from 'nodemailer';

export async function sendMagicLink(to: string, url: string): Promise<void> {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) {
    throw new Error('Email delivery is not configured. Set the SMTP environment variables.');
  }
  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: Number(SMTP_PORT) === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD }
  });
  await transport.sendMail({
    from: SMTP_FROM,
    to,
    subject: 'Your secure sign-in link',
    text: `Use this one-time link to sign in. It expires in 15 minutes: ${url}`,
    html: `<p>Use this one-time link to sign in. It expires in 15 minutes.</p><p><a href="${url}">Sign in securely</a></p><p>If you did not request this, you can ignore this email.</p>`
  });
}
