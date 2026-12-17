// Shared email shell: inline styles only, so it renders in email clients.

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Tagged template: interpolated values are escaped unless wrapped in `raw()`. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): string {
  let out = strings[0]!;
  values.forEach((v, i) => {
    out += toHtml(v) + strings[i + 1]!;
  });
  return out;
}

const RAW = Symbol('raw');
interface Raw {
  [RAW]: string;
}

export function raw(markup: string): Raw {
  return { [RAW]: markup };
}

function toHtml(v: unknown): string {
  if (Array.isArray(v)) return v.map(toHtml).join('');
  if (v && typeof v === 'object' && RAW in v) return (v as Raw)[RAW];
  if (v === undefined || v === null || v === false) return '';
  return escapeHtml(String(v));
}

export interface RenderedEmail {
  subject: string;
  html: string;
}

export function emailPage(subject: string, body: string): RenderedEmail {
  return {
    subject,
    html: html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:#f6f3ee;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ee;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;font-family:Georgia,'Times New Roman',serif;color:#2b2622;font-size:16px;line-height:1.55;">
<tr><td style="padding:32px 32px 8px;">
${raw(body)}
</td></tr>
<tr><td style="padding:16px 32px 32px;font-family:Helvetica,Arial,sans-serif;font-size:13px;color:#7a7067;">
You're getting this because you placed this order. Questions? Just reply to this email.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`,
  };
}

export const h1 = (text: string) =>
  html`<h1 style="margin:0 0 16px;font-size:24px;font-weight:normal;">${text}</h1>`;
export const p = (markup: string) => `<p style="margin:0 0 16px;">${markup}</p>`;
