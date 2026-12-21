export interface EmailTemplateResult {
  subject: string;
  html: string;
  text: string;
}

const BRAND_HEADER_HTML = `<div style="padding:24px 28px;border-bottom:1px solid #262626;display:flex;align-items:center;gap:12px">
  <span style="display:inline-block;width:28px;height:28px;border-radius:50%;background:#0047FF;text-align:center;line-height:28px;color:#F0EEE6;font-weight:800;font-family:sans-serif">✦</span>
  <span style="color:#F0EEE6;font-size:18px;font-weight:800;letter-spacing:2px;font-family:'Outfit',system-ui,sans-serif">PIXUS <span style="font-weight:500;letter-spacing:4px;font-size:12px;color:#9ca3af">AUTOMATION</span></span>
</div>`;

function wrapEmail(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#090909;color:#F0EEE6;font-family:'Outfit',system-ui,sans-serif">
  <div style="max-width:560px;margin:0 auto;background:#1A1A1A;border:1px solid #262626;border-radius:12px;overflow:hidden">
    ${BRAND_HEADER_HTML}
    <div style="padding:28px">
      <h1 style="margin:0 0 14px;font-size:22px;color:#F0EEE6">${title}</h1>
      ${bodyHtml}
      <p style="margin:24px 0 0;font-size:12px;color:#737373;border-top:1px solid #262626;padding-top:16px">Pixus Automation • Governed Multi-Tenant AI Orchestration</p>
    </div>
  </div>
</body></html>`;
}

export function renderWelcomeEmail(userName: string, portalUrl: string): EmailTemplateResult {
  const safeName = userName.replace(/[<>&"]/g, '');
  return {
    subject: 'Welcome to Pixus Automation',
    html: wrapEmail(
      `Welcome, ${safeName}`,
      `<p style="color:#d4d4d4;line-height:1.6">Your Pixus Automation workspace is ready. Complete your 10-question onboarding interview to tailor your tool stack, memory boundaries, and workflows.</p>
       <p style="margin:24px 0"><a href="${portalUrl}" style="display:inline-block;padding:12px 20px;background:#0047FF;color:#F5F5F5;text-decoration:none;border-radius:8px;font-weight:600">Open Pixus Workspace</a></p>`
    ),
    text: `Welcome to Pixus Automation, ${safeName}.\n\nOpen your workspace: ${portalUrl}`,
  };
}

export function renderAccessApprovedEmail(tenantId: string, loginUrl: string): EmailTemplateResult {
  return {
    subject: 'Your Pixus Automation access is approved',
    html: wrapEmail(
      'Access Approved',
      `<p style="color:#d4d4d4;line-height:1.6">Your access request for tenant <code style="background:#090909;padding:2px 6px;border-radius:4px;color:#F0EEE6">${tenantId}</code> has been approved.</p>
       <p style="margin:24px 0"><a href="${loginUrl}" style="display:inline-block;padding:12px 20px;background:#0047FF;color:#F5F5F5;text-decoration:none;border-radius:8px;font-weight:600">Sign In to Pixus</a></p>`
    ),
    text: `Your Pixus Automation access for tenant ${tenantId} is approved. Sign in: ${loginUrl}`,
  };
}

export function renderSupportAckEmail(ticketId: string, subject: string): EmailTemplateResult {
  const safeSubject = subject.replace(/[<>&"]/g, '');
  return {
    subject: `[Pixus Support #${ticketId}] Request received`,
    html: wrapEmail(
      'Support Request Received',
      `<p style="color:#d4d4d4;line-height:1.6">We received your support request (<strong>#${ticketId}</strong>): <em>${safeSubject}</em>.</p>
       <p style="color:#9ca3af;font-size:14px">Our team will review it within your tenant's support SLA.</p>`
    ),
    text: `Support request #${ticketId} received: ${safeSubject}`,
  };
}
