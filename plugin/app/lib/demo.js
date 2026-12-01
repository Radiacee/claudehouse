// Demo data: a believable day of web-dev work with Claude, written into a fresh data folder.
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { saveShot, writeSession, appendEvent, addNote } from './store.js';

// ---------- SVG mock screenshots (simple wireframes) ----------

const W = 1280;
const H = 800;

function svg(bg, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif">` +
    `<rect width="${W}" height="${H}" fill="${bg}"/>${body}</svg>`;
}

const rect = (x, y, w, h, fill, r = 0, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${extra}/>`;
const text = (x, y, s, size, fill, weight = 400, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${s}</text>`;
const lines = (x, y, widths, h, gap, fill) => widths.map((w, i) => rect(x, y + i * gap, w, h, fill, h / 2)).join('');

function browserChrome(fill, bar) {
  return rect(0, 0, W, 44, bar) + [24, 46, 68].map((x) => `<circle cx="${x}" cy="22" r="6" fill="${fill}"/>`).join('') + rect(110, 12, 520, 20, fill, 10);
}

const MOCKS = {
  hero: () => svg('#fff7f0',
    browserChrome('#f3d9c8', '#fbe9dd') +
    rect(0, 44, W, 64, '#ffffff') + text(56, 86, 'ACME', 24, '#1d3b39', 800) +
    [820, 920, 1020].map((x) => rect(x, 70, 70, 12, '#9bb3b0', 6)).join('') + rect(1120, 62, 110, 30, '#e8623f', 15) +
    text(80, 260, 'Spring linen,', 72, '#1d3b39', 800) + text(80, 340, 'made to last.', 72, '#1d3b39', 800) +
    lines(80, 380, [440, 380], 14, 28, '#9bb3b0') + rect(80, 460, 200, 56, '#e8623f', 28) + text(180, 495, 'Shop the drop', 18, '#fff', 700, 'middle') +
    rect(80, 540, 160, 56, 'none', 28, ' stroke="#1d3b39" stroke-width="2"') + rect(700, 150, 500, 560, '#f0b89e', 24) +
    `<circle cx="950" cy="380" r="150" fill="#e8623f" opacity=".35"/>` + rect(780, 520, 340, 120, '#fff7f0', 16) + lines(810, 550, [220, 160], 14, 30, '#d7a58c')),

  grid: () => svg('#ffffff',
    browserChrome('#d9e3e2', '#eef3f2') +
    text(80, 120, 'Featured products', 36, '#1d3b39', 800) + rect(1080, 96, 120, 34, 'none', 17, ' stroke="#1d3b39" stroke-width="2"') +
    [0, 1, 2, 3].map((i) => {
      const x = 80 + i * 285;
      const tones = ['#f0b89e', '#bfd8d2', '#f6dfa8', '#d8cdea'];
      return rect(x, 160, 260, 330, tones[i], 14) + rect(x + 16, 176, 56, 22, '#ffffff', 11) +
        lines(x, 510, [200, 120], 14, 28, '#9bb3b0') + text(x, 590, ['$48', '$62', '$35', '$90'][i], 22, '#1d3b39', 700);
    }).join('') +
    rect(80, 640, 1120, 2, '#e5ecea') + [0, 1, 2, 3].map((i) => rect(80 + i * 285, 670, 260, 90, '#f4f7f6', 14)).join('')),

  nav: () => svg('#111111',
    browserChrome('#2c2c2c', '#1b1b1b') +
    rect(0, 44, W, 96, '#111111') + text(64, 104, 'harbor/studio', 30, '#ffd23f', 800) +
    ['Work', 'Services', 'Studio', 'Journal'].map((s, i) => text(640 + i * 120, 100, s, 18, '#f2f2f2', 500)).join('') +
    rect(1110, 72, 120, 44, '#ffd23f', 22) + text(1170, 100, "Let's talk", 16, '#111', 700, 'middle') +
    rect(0, 140, W, 1, '#2c2c2c') +
    text(64, 330, 'We build sites', 96, '#f2f2f2', 800) + text(64, 440, 'that ship.', 96, '#ffd23f', 800) +
    lines(64, 500, [520, 440], 16, 32, '#3a3a3a') + rect(64, 600, 1152, 150, '#1d1d1d', 16) +
    [0, 1, 2].map((i) => rect(96 + i * 380, 630, 340, 90, '#262626', 12)).join('')),

  navMobile: () => svg('#2a2a2a',
    rect(440, 20, 400, 760, '#111111', 36) + rect(460, 60, 360, 56, '#111111') + text(476, 98, 'harbor/studio', 22, '#ffd23f', 800) +
    [0, 1, 2].map((i) => rect(774, 80 + i * 10, 30, 3, '#f2f2f2', 1.5)).join('') +
    rect(440, 130, 400, 650, '#ffd23f', 0) +
    ['Work', 'Services', 'Studio', 'Journal'].map((s, i) => text(476, 220 + i * 72, s, 40, '#111', 800)).join('') +
    rect(476, 560, 328, 60, '#111111', 30) + text(640, 598, "Let's talk", 20, '#ffd23f', 700, 'middle') +
    lines(476, 660, [240, 180], 12, 26, '#c9a62f') + rect(440, 740, 400, 40, '#ffd23f', 0)),

  footer: () => svg('#f4f2ec',
    browserChrome('#dedad0', '#ebe8df') +
    rect(64, 90, 1152, 220, '#ffd23f', 20) + text(110, 180, 'Get the harbor letter', 44, '#111', 800) +
    lines(110, 210, [420], 14, 0, '#8f7a22') + rect(700, 160, 340, 60, '#ffffff', 30) + rect(1050, 160, 120, 60, '#111111', 30) +
    text(1110, 197, 'Join', 18, '#ffd23f', 700, 'middle') +
    rect(0, 360, W, 440, '#111111') + text(64, 430, 'harbor/studio', 28, '#ffd23f', 800) +
    [0, 1, 2, 3].map((c) => text(520 + c * 180, 430, ['Work', 'Studio', 'Social', 'Legal'][c], 16, '#9a9a9a', 700) +
      lines(520 + c * 180, 460, [110, 90, 120, 80], 10, 30, '#3d3d3d')).join('') +
    rect(64, 700, 1152, 1, '#2c2c2c') + lines(64, 730, [260], 10, 0, '#3d3d3d')),

  email: () => svg('#e9eef2',
    rect(340, 30, 600, 740, '#ffffff', 8) + rect(340, 30, 600, 70, '#ffffff', 8) + text(640, 75, 'BLOOM &amp; CO', 22, '#2f6b4f', 800, 'middle') +
    rect(340, 100, 600, 280, '#bfe3cf') + `<circle cx="520" cy="240" r="90" fill="#f7b6c8"/><circle cx="700" cy="220" r="120" fill="#ffffff" opacity=".55"/><circle cx="820" cy="300" r="60" fill="#f7b6c8" opacity=".8"/>` +
    text(640, 440, 'Spring has sprung.', 38, '#1f3d31', 800, 'middle') + text(640, 488, '30% off everything that blooms.', 20, '#2f6b4f', 500, 'middle') +
    lines(430, 520, [420, 360], 12, 26, '#c8d6cf') + rect(520, 590, 240, 58, '#f25f8a', 29) + text(640, 626, 'Shop the sale', 19, '#fff', 700, 'middle') +
    rect(340, 690, 600, 80, '#f3f7f5') + lines(440, 715, [400, 300], 10, 24, '#c8d6cf')),

  emailDark: () => svg('#0f1412',
    rect(340, 30, 600, 740, '#1a2320', 8) + text(640, 75, 'BLOOM &amp; CO', 22, '#9fe0bf', 800, 'middle') +
    rect(340, 100, 600, 280, '#24433a') + `<circle cx="520" cy="240" r="90" fill="#c96a88"/><circle cx="820" cy="300" r="60" fill="#c96a88" opacity=".8"/>` +
    text(640, 440, 'Spring has sprung.', 38, '#eef5f1', 800, 'middle') + text(640, 488, '30% off everything that blooms.', 20, '#9fe0bf', 500, 'middle') +
    lines(430, 520, [420, 360], 12, 26, '#33433d') + rect(520, 590, 240, 58, '#f25f8a', 29) + text(640, 626, 'Shop the sale', 19, '#fff', 700, 'middle') +
    rect(340, 690, 600, 80, '#141b19') + lines(440, 715, [400, 300], 10, 24, '#2b3833') +
    rect(980, 40, 260, 120, '#24302c', 12) + text(1000, 80, 'Gmail dark mode', 18, '#9fe0bf', 700) + lines(1000, 100, [200, 160], 10, 22, '#3a4a44')),

  cart: () => svg('#fff7f0',
    browserChrome('#f3d9c8', '#fbe9dd') + rect(0, 44, W, 756, '#1d3b39', 0, ' opacity=".35"') +
    rect(0, 44, 820, 756, '#fff7f0', 0, ' opacity=".55"') +
    rect(820, 44, 460, 756, '#ffffff') + text(852, 100, 'Your cart (2)', 28, '#1d3b39', 800) + text(1236, 100, '×', 30, '#1d3b39', 400, 'end') +
    rect(852, 128, 396, 12, '#e5ecea', 6) + rect(852, 128, 290, 12, '#e8623f', 6) + lines(852, 158, [300], 10, 0, '#9bb3b0') +
    [0, 1].map((i) => rect(852, 200 + i * 150, 110, 120, ['#f0b89e', '#bfd8d2'][i], 10) + lines(982, 214 + i * 150, [200, 120], 14, 28, '#9bb3b0') +
      rect(982, 280 + i * 150, 110, 34, 'none', 17, ' stroke="#9bb3b0" stroke-width="2"')).join('') +
    rect(852, 640, 396, 1, '#e5ecea') + text(852, 690, 'Subtotal', 20, '#1d3b39', 600) + text(1248, 690, '$110', 20, '#1d3b39', 800, 'end') +
    rect(852, 715, 396, 60, '#e8623f', 30) + text(1050, 752, 'Check out', 19, '#fff', 700, 'middle')),

  desktop: () => svg('#2b2f3a',
    rect(0, 0, W, 28, '#1c1f27') + rect(40, 60, 760, 680, '#fbfbfd', 10) + rect(40, 60, 760, 36, '#e9eaf0', 10) +
    rect(70, 120, 300, 40, '#111111', 6) + text(90, 148, 'harbor/studio', 18, '#ffd23f', 800) +
    rect(70, 180, 700, 520, '#f4f2ec', 6) + rect(90, 200, 660, 120, '#ffd23f', 10) + rect(90, 340, 660, 340, '#111111', 6) +
    rect(830, 60, 410, 680, '#1e2230', 10) + lines(860, 100, [300, 340, 260, 320, 200, 280, 330, 240], 10, 28, '#3a4056') +
    rect(860, 360, 350, 140, '#283048', 8) + lines(880, 385, [260, 300, 220], 10, 26, '#5b6a9a')),
};

// ---------- the day ----------

const PLAN = [
  {
    id: 'demo-acme-hero', project: 'acme-shop', path: '/Users/dev/sites/acme-shop', branch: 'feature/hero',
    title: 'Shopify theme: hero and product grid',
    turns: [
      { at: 2, len: 14, prompt: 'Convert the Lovable hero component into a Shopify section with an editable heading, subheading, button and image', reply: 'Built sections/hero-banner.liquid with schema settings for heading, subheading, button label, button link and image. Styles live in assets/section-hero.css and match the Lovable version at 1440, 1024 and 375 px.', tools: { Read: 3, Write: 2, Bash: 1 }, files: ['sections/hero-banner.liquid', 'assets/section-hero.css'], shots: [['hero', 'mcp__claude-in-chrome__computer']] },
      { at: 35, len: 9, prompt: 'The hero image crops the model\'s head on mobile. Add a focal point setting and use object-position', reply: 'Added an "Image focal point" select (top, center, bottom) and wired it to object-position. Mobile now keeps the face in frame.', tools: { Edit: 2, Read: 1 }, files: ['sections/hero-banner.liquid'] },
      { at: 70, len: 18, prompt: 'Build the featured product grid as a section: 4 columns on desktop, 2 on mobile, with a sale badge', reply: 'Added sections/featured-grid.liquid using the collection picker. Columns are a range setting (2 to 5), the sale badge shows when compare_at_price is higher than price.', tools: { Write: 2, Edit: 1, 'mcp__claude-in-chrome__computer': 3 }, files: ['sections/featured-grid.liquid', 'snippets/product-card.liquid', 'assets/section-grid.css'], shots: [['grid', 'mcp__claude-in-chrome__computer']] },
      { at: 130, len: 6, prompt: 'Run theme check and fix the warnings', reply: 'Theme check is clean: fixed 3 missing width/height attributes on images and one unused variable.', tools: { Bash: 2, Edit: 3 }, files: ['snippets/product-card.liquid', 'sections/hero-banner.liquid'] },
    ],
    tasks: [
      { subject: 'Hero section with editable settings', turn: 0, status: 'completed' },
      { subject: 'Fix hero crop on mobile', turn: 1, status: 'completed' },
      { subject: 'Featured product grid section', turn: 2, status: 'completed' },
      { subject: 'Collection page filters', turn: 3, status: 'pending' },
    ],
  },
  {
    id: 'demo-harbor-nav', project: 'harbor-studio', path: '/Users/dev/clients/harbor-studio', branch: null,
    title: 'Webflow build from Figma: nav and footer',
    turns: [
      { at: 170, len: 20, prompt: 'Pull the nav frame from Figma and build it in Webflow with Client-First classes', reply: 'Built the navbar with nav_component, nav_container, nav_menu and nav_button classes. The CTA uses the existing button is-primary combo class.', tools: { mcp__figma__get_design_context: 1, mcp__figma__get_screenshot: 1, mcp__webflow__data_element_builder: 4 }, files: [], shots: [['nav', 'mcp__figma__get_screenshot']] },
      { at: 200, len: 12, prompt: 'Add the mobile menu at the 991px breakpoint, full-screen yellow like the Figma tablet frame', reply: 'The menu opens full screen at tablet and below with the large link style from the style guide. Checked at 991, 767 and 478.', tools: { mcp__webflow__data_style_tool: 6, mcp__webflow__designer_tool: 2 }, files: [], shots: [['navMobile', 'mcp__webflow__element_snapshot_tool']] },
      { at: 235, len: 22, prompt: 'Build the footer with the newsletter form and four link columns', reply: 'Footer is in: newsletter block, four link columns and the legal row. The form posts to the existing Webflow form; I left the success message in the client\'s wording.', tools: { mcp__figma__get_design_context: 1, mcp__webflow__data_element_builder: 5, mcp__webflow__data_forms_tool: 1 }, files: [], shots: [['footer', 'mcp__webflow__element_snapshot_tool']] },
      { at: 290, len: 10, prompt: 'Update the style guide page with the new button variants', reply: 'Added is-secondary and is-text buttons to the style guide page, next to the existing primary button.', tools: { mcp__webflow__data_pages_tool: 1, mcp__webflow__data_element_builder: 2 }, files: [] },
    ],
    tasks: [
      { subject: 'Navbar from Figma', turn: 0, status: 'completed' },
      { subject: 'Mobile menu at 991px', turn: 1, status: 'completed' },
      { subject: 'Footer with newsletter form', turn: 2, status: 'in_progress' },
      { subject: 'Style guide: button variants', turn: 3, status: 'pending' },
    ],
  },
  {
    id: 'demo-spring-email', project: 'spring-sale-email', path: '/Users/dev/email/spring-sale-email', branch: 'main',
    title: 'Spring sale email for Bloom & Co',
    turns: [
      { at: 340, len: 8, prompt: 'Give me three subject line and headline concepts for the spring sale email. Catchy, not boring', reply: '1. "Spring has sprung (and so have the prices)"\n2. "30% off everything that blooms"\n3. "Fresh drops, fresh savings"\nConcept 2 is the clearest offer; concept 1 has the most personality.', tools: {}, files: [] },
      { at: 365, len: 24, prompt: 'Build concept 2 as MJML, 600px wide, with a bulletproof button and a hero image from the Figma file', reply: 'Built spring-sale.mjml and compiled spring-sale.html. The button is VML-backed for Outlook; images have alt text and fixed widths.', tools: { mcp__figma__get_design_context: 1, Write: 2, Bash: 2 }, files: ['spring-sale.mjml', 'dist/spring-sale.html'], shots: [['email', 'mcp__claude-in-chrome__computer']] },
      { at: 400, len: 15, prompt: 'Check dark mode in Gmail and Outlook and fix anything that inverts badly', reply: 'Added a dark-mode logo swap and kept the pink button colour fixed with a [data-ogsc] rule. Outlook.com still darkens the hero background slightly; that is expected.', tools: { Edit: 3, 'mcp__claude-in-chrome__computer': 4 }, files: ['spring-sale.mjml'], shots: [['emailDark', 'mcp__claude-in-chrome__computer']] },
    ],
    tasks: [
      { subject: 'Three headline concepts', turn: 0, status: 'completed' },
      { subject: 'Build concept 2 in MJML', turn: 1, status: 'completed' },
      { subject: 'Dark mode QA in Gmail and Outlook', turn: 2, status: 'in_progress' },
    ],
  },
  {
    id: 'demo-acme-cart', project: 'acme-shop', path: '/Users/dev/sites/acme-shop', branch: 'feature/cart-drawer',
    title: 'Cart drawer with free shipping bar',
    turns: [
      { at: 440, len: 20, prompt: 'Add a slide-out cart drawer that updates with the Ajax cart API instead of going to /cart', reply: 'Added snippets/cart-drawer.liquid and assets/cart-drawer.js. Add-to-cart now opens the drawer and re-renders it with the Section Rendering API; quantity changes update in place.', tools: { Write: 2, Edit: 2, Read: 4, 'mcp__claude-in-chrome__computer': 2 }, files: ['snippets/cart-drawer.liquid', 'assets/cart-drawer.js', 'layout/theme.liquid'], shots: [['cart', 'mcp__claude-in-chrome__computer']] },
      { at: 470, len: 12, prompt: 'Show a free shipping progress bar in the drawer, threshold from a theme setting', reply: 'The bar reads the threshold from settings.free_shipping_threshold and shows how much is left. It is in, but the copy still needs the client\'s wording.', tools: { Edit: 3, Read: 1 }, files: ['snippets/cart-drawer.liquid', 'config/settings_schema.json'] },
    ],
    tasks: [
      { subject: 'Ajax cart drawer', turn: 0, status: 'completed' },
      { subject: 'Free shipping progress bar', turn: 1, status: 'pending' },
    ],
  },
];

const LAST_MINUTE = 482;

/** Fill an empty data folder with one demo day (today). */
export function writeDemo(home) {
  const sessionsDir = join(home, 'sessions');
  if (existsSync(sessionsDir) && readdirSync(sessionsDir).length) {
    throw new Error(`${home} already has sessions; pick an empty folder for demo data.`);
  }
  const prevHome = process.env.CLAUDEHOUSE_HOME;
  process.env.CLAUDEHOUSE_HOME = home;
  try {
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'config.json'), JSON.stringify({ demo: true }, null, 2));

    // Spread the day from 09:00 to a little before now (compressed if it is early).
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const startMin = nowMin >= 600 ? 540 : Math.max(5, nowMin - 60);
    const scale = Math.min(1, Math.max(0.02, (nowMin - 5 - startMin) / (LAST_MINUTE + 12)));
    const at = (min, extra = 0) => {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setTime(d.getTime() + (startMin + min * scale) * 60000 + extra);
      return d.toISOString();
    };

    let shotCount = 0;
    for (const plan of PLAN) {
      const shots = [];
      const turns = plan.turns.map((t, index) => {
        const startedAt = at(t.at);
        const endedAt = at(t.at + t.len);
        const ids = [];
        for (const [mock, label] of t.shots || []) {
          const rec = saveShot(Buffer.from(MOCKS[mock]()), 'image/svg+xml', at(t.at + t.len * 0.7), 'demo', label);
          ids.push(rec.id);
          shots.push({ ...rec, turn: index });
          shotCount++;
        }
        return { index, startedAt, endedAt, prompt: t.prompt, reply: t.reply, tools: t.tools, files: t.files, shots: ids, error: false };
      });
      const tasks = plan.tasks.map((t, i) => {
        const turn = plan.turns[t.turn];
        return {
          id: String(i + 1), subject: t.subject, description: '', status: t.status,
          createdAt: at(turn.at, 30000), completedAt: t.status === 'completed' ? at(turn.at + turn.len, -20000) : null,
        };
      });
      const files = new Set(turns.flatMap((t) => t.files));
      writeSession({
        v: 1, id: plan.id, source: 'claude-code', projectPath: plan.path, projectName: plan.project,
        gitBranch: plan.branch, entrypoint: 'cli', version: 'demo', title: plan.title, models: ['claude-opus-5-5'],
        startedAt: turns[0].startedAt, endedAt: turns[turns.length - 1].endedAt,
        activeMs: turns.reduce((a, t) => a + (Date.parse(t.endedAt) - Date.parse(t.startedAt)), 0),
        turns, tasks, shots,
        stats: {
          prompts: turns.length, toolCalls: turns.reduce((a, t) => a + Object.values(t.tools).reduce((x, y) => x + y, 0), 0),
          filesTouched: files.size, tasksTotal: tasks.length, tasksDone: tasks.filter((t) => t.status === 'completed').length, shots: shots.length,
        },
        transcript: null,
      });
    }

    // A desktop capture the hook would have taken when the navbar task completed.
    const nav = PLAN[1];
    const navTs = at(nav.turns[0].at + nav.turns[0].len, 5000);
    const desk = saveShot(Buffer.from(MOCKS.desktop()), 'image/svg+xml', navTs, 'demo', 'Navbar from Figma');
    appendEvent({ ts: navTs, event: 'TaskCompleted', sessionId: nav.id, cwd: nav.path, taskId: '1', taskSubject: 'Navbar from Figma' });
    appendEvent({ ts: navTs, event: 'shot', sessionId: nav.id, cwd: nav.path, trigger: 'task', taskId: '1', taskSubject: 'Navbar from Figma', shot: desk });
    shotCount++;

    addNote({ ts: at(330), text: 'Sent the acme-shop preview link to the client. Waiting on final copy for the hero.', project: 'acme-shop', shot: null });

    return { sessions: PLAN.length, shots: shotCount };
  } finally {
    if (prevHome === undefined) delete process.env.CLAUDEHOUSE_HOME;
    else process.env.CLAUDEHOUSE_HOME = prevHome;
  }
}
