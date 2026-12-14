export class ResendEmailProvider {
  constructor({ apiKey, fromEmail, fetchImpl = globalThis.fetch, endpoint = 'https://api.resend.com/emails' }) {
    this.apiKey = apiKey;
    this.fromEmail = fromEmail;
    this.fetchImpl = fetchImpl;
    this.endpoint = endpoint;
  }

  async send({ to, subject, html, text }) {
    if (!this.apiKey || !this.fromEmail) throw new Error('Resend is not configured.');
    const response = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ from: this.fromEmail, to: [to], subject, html, text }),
    });
    if (!response.ok) throw new Error('Resend rejected the email request.');
    const payload = await response.json().catch(() => ({}));
    return { provider: 'resend', messageId: payload.id || null };
  }
}

export function emailProviderFor(config, options = {}) {
  return config?.resendApiKey && config?.resendFromEmail ? new ResendEmailProvider({ apiKey: config.resendApiKey, fromEmail: config.resendFromEmail, ...options }) : null;
}
