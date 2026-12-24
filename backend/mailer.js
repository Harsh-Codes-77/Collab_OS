import nodemailer from 'nodemailer'

export function isMailerConfigured() {
  return Boolean((process.env.SMTP_HOST || '').trim())
}

export async function sendMail({ to, subject, text, html }) {
  if (!isMailerConfigured()) {
    const err = new Error('SMTP mailer is not configured')
    err.code = 'SMTP_NOT_CONFIGURED'
    throw err
  }
  const host = (process.env.SMTP_HOST || '').trim()
  const port = Number(process.env.SMTP_PORT) || 587
  const secure = process.env.SMTP_SECURE === '1' || process.env.SMTP_SECURE === 'true' || port === 465
  const user = (process.env.SMTP_USER || '').trim()
  const pass = process.env.SMTP_PASS || ''
  const from = (process.env.SMTP_FROM || user || 'noreply@collabos.local').trim()

  const transportOpts = {
    host,
    port,
    secure,
    tls: {
      rejectUnauthorized: process.env.SMTP_REJECT_UNAUTHORIZED !== '0',
    },
  }
  if (process.env.SMTP_IGNORE_TLS === '1' || host === '127.0.0.1' || host === 'localhost') {
    transportOpts.ignoreTLS = true
    transportOpts.secure = false
  }
  if (user) {
    transportOpts.auth = { user, pass }
  }

  const transporter = nodemailer.createTransport(transportOpts)
  return transporter.sendMail({
    from,
    to,
    subject,
    text,
    ...(html ? { html } : {}),
  })
}
