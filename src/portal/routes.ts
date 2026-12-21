const PIXUS_FAVICON = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'><path d='M64 14C42 14 25 31 25 53C25 65 30 76 39 83C34 71 36 56 45 46C55 35 71 32 85 38C78 23 72 14 64 14Z' fill='%23F0EEE6'/><path d='M64 46L67.2 58.8L78 51L70.2 61.8L83 64L70.2 66.2L78 77L67.2 69.2L64 82L60.8 69.2L50 77L57.8 66.2L45 64L57.8 61.8L50 51L60.8 58.8Z' fill='%230047FF'/></svg>`;

const PIXUS_EMBLEM_SVG = `<svg width="44" height="44" viewBox="0 0 128 128" fill="none" aria-hidden="true"><path d="M64 14C42 14 25 31 25 53C25 65 30 76 39 83C34 71 36 56 45 46C55 35 71 32 85 38C78 23 72 14 64 14Z" fill="#F0EEE6"/><path d="M21 89C32 108 56 114 75 103C85 97 92 87 94 76C86 86 72 92 59 89C45 86 34 74 32 59C23 71 17 82 21 89Z" fill="#F0EEE6" opacity="0.92"/><path d="M107 89C118 70 112 46 93 35C83 29 71 28 60 32C73 34 85 43 89 56C93 70 88 85 76 94C91 96 103 96 107 89Z" fill="#F0EEE6" opacity="0.86"/><path d="M64 46L67.2 58.8L78 51L70.2 61.8L83 64L70.2 66.2L78 77L67.2 69.2L64 82L60.8 69.2L50 77L57.8 66.2L45 64L57.8 61.8L50 51L60.8 58.8Z" fill="#0047FF"/></svg>`;

export function renderLoginPage(errorMsg?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <link rel="icon" href="${PIXUS_FAVICON}" />
  <title>Pixus Automation — Sign In</title>
  <style>
    body { font-family: 'Outfit', system-ui, sans-serif; background: #090909; color: #F0EEE6; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    .card { background: #1A1A1A; border: 1px solid #262626; border-radius: 14px; padding: 2.25rem; max-width: 400px; width: 90%; text-align: center; }
    .btn { display: inline-block; background: #0047FF; color: #F5F5F5; text-decoration: none; padding: 0.75rem 1.25rem; border-radius: 8px; font-weight: 600; margin-top: 1rem; }
    .err { color: #f87171; font-size: 0.9rem; margin-top: 0.75rem; }
  </style>
</head>
<body>
  <main class="card">
    ${PIXUS_EMBLEM_SVG}
    <h1 style="margin:0.75rem 0 0.25rem;letter-spacing:1px">Pixus Automation</h1>
    <p style="color:#a3a3a3;margin-top:0">Sign in with your Google account to access Pixus.</p>
    ${errorMsg ? `<p class="err">${errorMsg}</p>` : ''}
    <a class="btn" href="/auth/google">Continue with Google</a>
  </main>
</body>
</html>`;
}

export function renderWelcomePortal(opts: {
  name: string;
  bio: string;
  roadmap: string[];
  links: Array<{ label: string; category: string; url: string }>;
  csrfToken: string;
  userEmail: string;
}): string {
  const linkItems = opts.links
    .map((l) => `<li><a href="${l.url}" target="_blank" rel="noopener noreferrer">${l.label}</a> (${l.category})</li>`)
    .join('');
  const roadmapItems = opts.roadmap.map((r) => `<li>${r}</li>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <link rel="icon" href="${PIXUS_FAVICON}" />
  <title>Pixus Automation — Creator Welcome Portal</title>
  <style>
    body { font-family: 'Outfit', system-ui, sans-serif; background: #090909; color: #F0EEE6; margin: 0; padding: 2rem; line-height: 1.5; }
    .wrap { max-width: 860px; margin: 0 auto; display: grid; gap: 1.25rem; }
    .card { background: #111827; border: 1px solid #1f2937; border-radius: 12px; padding: 1.25rem; }
    .top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem; }
    .btn { background: #2563eb; color: #fff; border: 0; padding: 0.65rem 1.1rem; border-radius: 8px; text-decoration: none; font-weight: 600; cursor: pointer; }
    .btn-sec { background: #374151; color: #f9fafb; }
    input, select, textarea { width: 100%; padding: 0.5rem; margin: 0.35rem 0 0.75rem; background: #0b0f19; color: #f1f5f9; border: 1px solid #374151; border-radius: 6px; box-sizing: border-box; }
    a { color: #60a5fa; }
  </style>
</head>
<body>
  <main class="wrap">
    <header class="card top">
      <div>
        <h1>Welcome to Pixus Automation</h1>
        <p>Signed in as ${opts.userEmail}</p>
      </div>
      <div style="display:flex;gap:0.5rem;">
        <a class="btn" href="/app">Skip Introduction</a>
        <form method="POST" action="/auth/logout" style="margin:0;">
          <input type="hidden" name="csrf_token" value="${opts.csrfToken}" />
          <button class="btn btn-sec" type="submit">Sign Out</button>
        </form>
      </div>
    </header>
    <section class="card">
      <h2>${opts.name}</h2>
      <p>${opts.bio}</p>
    </section>
    <section class="card">
      <h2>Socials, Products &amp; Public Resources</h2>
      <ul>${linkItems}</ul>
    </section>
    <section class="card">
      <h2>Product Roadmap</h2>
      <ul>${roadmapItems}</ul>
    </section>
    <section class="card">
      <h2>Support Request</h2>
      <form method="POST" action="/api/support">
        <input type="hidden" name="csrf_token" value="${opts.csrfToken}" />
        <label>Subject<input name="subject" required maxlength="120" /></label>
        <label>Category
          <select name="category">
            <option value="general">General</option>
            <option value="bug">Bug Report</option>
            <option value="access">Access / Account</option>
          </select>
        </label>
        <label>Message<textarea name="message" rows="4" required maxlength="2000"></textarea></label>
        <button class="btn" type="submit">Submit Support Request</button>
      </form>
    </section>
  </main>
</body>
</html>`;
}
